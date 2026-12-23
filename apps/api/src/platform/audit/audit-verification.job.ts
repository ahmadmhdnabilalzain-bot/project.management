/**
 * The daily verification of the audit chain and the anchor of its head (threat model D-09).
 * It reads as `pm_auditor`, which can write nothing, and it never repairs: a chain that fails is
 * reported, gets no new anchor, and stays for a person (runbook `audit-chain-verification.md`).
 */
import { metrics } from '@opentelemetry/api';
import { sql } from 'drizzle-orm';
import { defineJob, type AuditResources, type JobContext } from '../jobs/define-job.js';
import type { EventLogger } from '../events/observability/ports.js';
import { createCounter, type TypedCounter } from '../telemetry/metrics/instruments.js';
import { AuditAnchorBucketNotLockedError, type AuditAnchorStore } from './audit-anchor-store.js';
import { chainCheckFields, checkChain, type ChainCheck } from './chain-check.js';

export const AUDIT_VERIFICATION_JOB = 'tenancy.audit-chain-verification';

export class AuditChainFailedError extends Error {
  readonly code = 'AUDIT_CHAIN_FAILED';

  constructor() {
    super('The audit chain failed its verification. No anchor was written.');
    this.name = 'AuditChainFailedError';
  }
}

export interface AuditVerificationDependencies {
  readonly audit: Extract<AuditResources, { database: unknown }>;
  readonly logger: EventLogger;
  readonly checks?: TypedCounter<'pm.audit.chain.checks'>;
  readonly now?: () => Date;
}

/** A store whose bucket is not locked is compared with, never written to. */
async function lockProblem(
  anchors: AuditAnchorStore | null,
): Promise<AuditAnchorBucketNotLockedError | null> {
  try {
    await anchors?.assertLocked();
    return null;
  } catch (error) {
    if (error instanceof AuditAnchorBucketNotLockedError) {
      return error;
    }
    throw error;
  }
}

async function anchorHead(
  anchors: AuditAnchorStore | null,
  tenantId: string,
  check: Extract<ChainCheck, { headSeq: number }>,
  now: Date,
): Promise<boolean> {
  if (anchors === null || check.headSeq === 0) {
    return false;
  }
  const { headSeq: seq, headHash } = check;
  return (await anchors.put({ tenantId, seq, headHash, anchoredAt: now })) === 'written';
}

export async function verifyAndAnchor(
  { audit, logger, checks, now = () => new Date() }: AuditVerificationDependencies,
  signal: JobContext['signal'],
): Promise<Record<string, number>> {
  const { database, anchors } = audit;
  const found = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  const tenantId = found.rows[0]?.id ?? null;
  if (tenantId === null) {
    logger.warn({ job: AUDIT_VERIFICATION_JOB }, 'no single tenant: no audit chain verified');
    return { verified: 0 };
  }
  // A store that cannot answer leaves the chain to be walked anyway; its error is thrown after.
  let lockCheckFailure: { error: unknown } | undefined;
  const unlocked = await lockProblem(anchors).catch((error: unknown) => {
    lockCheckFailure = { error };
    return null;
  });
  const check = await checkChain(database, tenantId, { anchors, signal });
  checks?.add(1, { 'pm.audit.outcome': check.outcome });
  if (check.outcome !== 'intact') {
    logger.error(
      {
        event: 'audit.chain.failed',
        code: 'AUDIT_CHAIN_FAILED',
        ...chainCheckFields(tenantId, check),
      },
      'audit chain verification failed: see the runbook audit-chain-verification.md',
    );
    throw new AuditChainFailedError();
  }
  if (unlocked !== null) {
    throw unlocked;
  }
  if (lockCheckFailure !== undefined) {
    throw lockCheckFailure.error;
  }
  const written = await anchorHead(anchors, tenantId, check, now());
  logger.info(
    { event: 'audit.chain.verified', ...chainCheckFields(tenantId, check), anchored: written },
    'audit chain verified',
  );
  return {
    verified: 1,
    headSeq: check.headSeq,
    anchorsWritten: written ? 1 : 0,
    anchorConfigured: anchors === null ? 0 : 1,
  };
}

export const auditVerificationJob = defineJob({
  name: AUDIT_VERIFICATION_JOB,
  module: 'tenancy',
  everyMs: 86_400_000,
  timeLimitMs: 3_600_000,
  usesAuditLogin: true,
  create: ({ audit, logger }) => {
    if (audit === undefined || 'unavailable' in audit) {
      return { unavailable: audit?.unavailable ?? 'this process has no audit login' };
    }
    const checks = createCounter(metrics.getMeter('pm.audit'), 'pm.audit.chain.checks');
    return { run: ({ signal }) => verifyAndAnchor({ audit, logger, checks }, signal) };
  },
});
