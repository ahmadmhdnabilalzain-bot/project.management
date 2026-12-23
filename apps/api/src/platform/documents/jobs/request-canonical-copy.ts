import { randomUUID } from 'node:crypto';
import {
  documentCanonicalCopyRequestedV1,
  PROBLEM_CODES,
  type CanonicalCopyFailureCode,
} from '@pm/contracts';
import { and, eq, gte, lt, lte, or, sql } from 'drizzle-orm';
import { currentPartyOrgId } from '../../database/schema/current-scope.js';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import { DomainError } from '../../errors/domain-error.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import type { JobStatus } from '../../events/consumers/leased-job-store.js';
import { publicCopyFailure } from './copy-failure.js';
import { grtDocumentJobs } from './document-job.schema.js';

/** A scanned PDF on a grant-protected record, and the company that added it. */
export interface CanonicalCopyRequest {
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly attachmentId: string;
  readonly orgId: string;
  readonly sourceSha256: string;
}

export interface CanonicalCopyState {
  readonly jobId: string;
  readonly status: JobStatus;
  readonly failureCode: CanonicalCopyFailureCode | null;
  readonly hiddenLayers: number | null;
  readonly omittedMarks: number | null;
  readonly resultAttachmentId: string | null;
  readonly resultSha256: string | null;
}

/**
 * Asks for the canonical copy of a file, in the caller's transaction, which is scoped to the
 * company that added it. The job and its event exist if and only if that transaction commits.
 * Asking again for the same file changes nothing.
 */
export async function requestCanonicalCopy(
  tx: TenantTransaction,
  outbox: Outbox,
  request: CanonicalCopyRequest,
): Promise<{ readonly jobId: string; readonly created: boolean }> {
  const { projectId, orgId, attachmentId } = request;
  const jobId = randomUUID();
  const inserted = await tx
    .insert(grtDocumentJobs)
    .values({
      id: jobId,
      tenantId: sql`${currentTenantId}`,
      projectId,
      recordType: request.recordType,
      recordId: request.recordId,
      attachmentId,
      requestedOrgId: orgId,
      sourceSha256: request.sourceSha256,
    })
    .onConflictDoNothing({ target: grtDocumentJobs.attachmentId })
    .returning({ id: grtDocumentJobs.id })
    .catch((error: unknown) => {
      throw refusedWrite(error) ? writeForbidden() : error;
    });
  if (inserted.length === 0) {
    const existing = await readCanonicalCopy(tx, attachmentId);
    if (existing === undefined) {
      throw new Error(`The canonical copy job of attachment ${attachmentId} is not visible.`);
    }
    return { jobId: existing.jobId, created: false };
  }
  await emitRequest(tx, outbox, { jobId, attachmentId, orgId, projectId, version: 1 });
  return { jobId, created: true };
}

/** A queued job is asked for again no sooner than this after the last time. */
const ASK_AGAIN_AFTER = sql`interval '5 minutes'`;
/** The first request and ten restarts. A file that needs more will not be made by another. */
const MAX_REQUESTS = 11;

/**
 * Sends the request again for a copy that stays queued: its deliveries ran out, or it met an
 * outage. In the caller's transaction, scoped to the company whose file it is. A job that ended,
 * is being made, or was asked for a moment ago is left alone; `false` says so.
 *
 * A suspended company is refused with a `403` (row security lets it write nothing), and a file
 * asked for ten times again with `CANONICAL_COPY_RESTART_LIMIT`. Both end the transaction.
 */
export async function restartCanonicalCopy(
  tx: TenantTransaction,
  outbox: Outbox,
  attachmentId: string,
): Promise<boolean> {
  const { status, leaseUntil, requests, requestedAt, requestedOrgId } = grtDocumentJobs;
  const waiting = and(
    eq(grtDocumentJobs.attachmentId, attachmentId),
    eq(requestedOrgId, currentPartyOrgId),
    or(eq(status, 'queued'), and(eq(status, 'running'), lte(leaseUntil, sql`now()`))),
    lte(requestedAt, sql`now() - ${ASK_AGAIN_AFTER}`),
  );
  const [job] = await tx
    .update(grtDocumentJobs)
    .set({ requests: sql`${requests} + 1`, requestedAt: sql`now()` })
    .where(and(waiting, lt(requests, MAX_REQUESTS)))
    .returning({
      jobId: grtDocumentJobs.id,
      orgId: requestedOrgId,
      projectId: grtDocumentJobs.projectId,
      version: requests,
    })
    .catch((error: unknown) => {
      throw refusedWrite(error) ? writeForbidden() : error;
    });
  if (job === undefined) {
    const spent = await tx.$count(grtDocumentJobs, and(waiting, gte(requests, MAX_REQUESTS)));
    if (spent > 0) throw restartLimitReached();
    return false;
  }
  await emitRequest(tx, outbox, { ...job, attachmentId });
  return true;
}

/** Row security's refusal of the company's write, which the driver's error wraps. */
function refusedWrite(error: unknown): boolean {
  for (let at: unknown = error; at instanceof Error; at = at.cause) {
    const { code } = at as Error & { readonly code?: unknown };
    if (code === '42501') return /"grt_writer_(insert|update)"/.test(at.message);
  }
  return false;
}

const writeForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'Your company may not change this file now.');

const restartLimitReached = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.canonicalCopyRestartLimit,
    422,
    'This file could not be prepared. Upload it again.',
  );

async function emitRequest(
  tx: TenantTransaction,
  outbox: Outbox,
  job: {
    readonly jobId: string;
    readonly attachmentId: string;
    readonly orgId: string;
    readonly projectId: string;
    readonly version: number;
  },
): Promise<void> {
  const { jobId, attachmentId, orgId, projectId, version } = job;
  await outbox.emit(tx, documentCanonicalCopyRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: version,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
  });
}

/** The state of a file's copy as the caller's company may see it; `undefined` when there is none. */
export async function readCanonicalCopy(
  tx: TenantTransaction,
  attachmentId: string,
): Promise<CanonicalCopyState | undefined> {
  const [job] = await tx
    .select({
      jobId: grtDocumentJobs.id,
      status: grtDocumentJobs.status,
      failureCode: grtDocumentJobs.failureCode,
      hiddenLayers: grtDocumentJobs.hiddenLayers,
      omittedMarks: grtDocumentJobs.omittedMarks,
      resultAttachmentId: grtDocumentJobs.resultAttachmentId,
      resultSha256: grtDocumentJobs.resultSha256,
    })
    .from(grtDocumentJobs)
    .where(eq(grtDocumentJobs.attachmentId, attachmentId));
  if (job === undefined) return undefined;
  const { failureCode, status } = job;
  return {
    ...job,
    failureCode: failureCode === null ? null : publicCopyFailure(failureCode, status === 'failed'),
  };
}
