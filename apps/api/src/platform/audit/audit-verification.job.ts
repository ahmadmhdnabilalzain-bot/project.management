/**
 * The daily verification of the audit chain and the anchor of its head (threat model D-09).
 * It reads as `pm_auditor`, which can write nothing, and it never repairs: a chain that fails is
 * reported, gets no new anchor, and stays for a person (runbook `audit-chain-verification.md`).
 */
import { metrics } from '@opentelemetry/api';
import { sql } from 'drizzle-orm';
import { defineJob, type AuditResources, type JobContext } from '../jobs/define-job.js';
import type { Database } from '../database/database.js';
import type { EventLogger } from '../events/observability/ports.js';
import { createCounter, type TypedCounter } from '../telemetry/metrics/instruments.js';
import { AuditAnchorBucketNotLockedError, type AuditAnchorStore } from './audit-anchor-store.js';
import { chainCheckFields, chainFailed, checkChain, type ChainCheck } from './chain-check.js';

export const AUDIT_VERIFICATION_JOB = 'tenancy.audit-chain-verification';

const HOUR_MS = 3_600_000;
/** No run is given less, and no run more than {@link MAXIMUM_LIMIT_MS}. */
const MINIMUM_LIMIT_MS = HOUR_MS;
export const MAXIMUM_LIMIT_MS = 12 * HOUR_MS;
/** The slowest walk a run is given time for. */
const SLOWEST_ENTRIES_PER_SECOND = 500;
/** A run that used this share of its limit is warned about. */
const WARNED_SHARE = 0.5;

/**
 * The time a run is given grows with the chain. It is not resumed from where an earlier run
 * stopped: entries verified then may have been changed since.
 */
export const timeLimitFor = (entries: number): number =>
  Math.min(
    MAXIMUM_LIMIT_MS,
    Math.max(MINIMUM_LIMIT_MS, Math.ceil(entries / SLOWEST_ENTRIES_PER_SECOND) * 1_000),
  );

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
  { headSeq: seq, headHash }: ChainCheck,
  now: Date,
): Promise<boolean> {
  if (anchors === null || seq === undefined || headHash === undefined || seq === 0) {
    return false;
  }
  return (await anchors.put({ tenantId, seq, headHash, anchoredAt: now })) === 'written';
}

/** What a passing check still has to say. */
function reportDoubts(logger: EventLogger, tenantId: string, check: ChainCheck): void {
  if (check.faults.length > 0) {
    logger.error(
      { code: 'AUDIT_ANCHOR_SECOND_VERSION', ...chainCheckFields(tenantId, check) },
      'a day has a second, different anchor; the first one counts',
    );
  }
  if (check.outcome === 'no_anchor') {
    logger.warn(
      { code: 'AUDIT_CHAIN_UNANCHORED', ...chainCheckFields(tenantId, check) },
      'the audit chain has no anchor at all: expected only on the first run with this bucket',
    );
  }
}

/** How fast the chain was walked, so that an operator sees the time limit coming. */
function reportRate(logger: EventLogger, entries: number, elapsedMs: number): void {
  const limitMs = timeLimitFor(entries);
  const fields = {
    entries,
    walkMs: Math.round(elapsedMs),
    entriesPerSecond: Math.round((entries * 1_000) / Math.max(elapsedMs, 1)),
    limitMs,
  };
  if (elapsedMs > limitMs * WARNED_SHARE) {
    logger.warn(
      { code: 'AUDIT_VERIFICATION_SLOW', ...fields },
      'the audit verification used more than half of its time limit',
    );
  } else {
    logger.info(fields, 'audit chain walked');
  }
}

async function chainLength(database: Database, tenantId: string): Promise<number> {
  const { rows } = await database.withTenant(tenantId, (transaction) =>
    transaction.execute<{ head: string | null }>(sql`select max(seq) as head from audit_event`),
  );
  return Number(rows[0]?.head ?? 0);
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
  // A store that cannot answer leaves the chain to be walked anyway; its error is thrown after.
  let lockCheckFailure: { error: unknown } | undefined;
  const unlocked = await lockProblem(anchors).catch((error: unknown) => {
    lockCheckFailure = { error };
    return null;
  });
  const entries = tenantId === null ? 0 : await chainLength(database, tenantId);
  const startedAt = performance.now();
  const check = await checkChain(database, tenantId, {
    anchors,
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeLimitFor(entries))]),
    now: now(),
  });
  checks?.add(1, { 'pm.audit.outcome': check.outcome });
  if (chainFailed(check)) {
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
  if (tenantId === null) {
    logger.warn({ job: AUDIT_VERIFICATION_JOB }, 'no single tenant: no audit chain verified');
    return { verified: 0 };
  }
  reportRate(logger, entries, performance.now() - startedAt);
  reportDoubts(logger, tenantId, check);
  const written = await anchorHead(anchors, tenantId, check, now());
  logger.info(
    { event: 'audit.chain.verified', ...chainCheckFields(tenantId, check), anchored: written },
    'audit chain verified',
  );
  return {
    verified: 1,
    headSeq: check.headSeq ?? 0,
    anchorsCompared: check.anchorsCompared,
    anchorsWritten: written ? 1 : 0,
    anchorConfigured: anchors === null ? 0 : 1,
  };
}

export const auditVerificationJob = defineJob({
  name: AUDIT_VERIFICATION_JOB,
  module: 'tenancy',
  everyMs: 86_400_000,
  // The ceiling; each run gives itself the time its chain's length calls for. The scheduler asks
  // a job to stop at 80% of this, so that share must not be below the longest run.
  timeLimitMs: MAXIMUM_LIMIT_MS / 0.8,
  usesAuditLogin: true,
  create: ({ audit, logger }) => {
    if (audit === undefined || 'unavailable' in audit) {
      return { unavailable: audit?.unavailable ?? 'this process has no audit login' };
    }
    const checks = createCounter(metrics.getMeter('pm.audit'), 'pm.audit.chain.checks');
    return { run: ({ signal }) => verifyAndAnchor({ audit, logger, checks }, signal) };
  },
});
