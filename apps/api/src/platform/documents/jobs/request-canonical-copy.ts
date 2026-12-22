import { randomUUID } from 'node:crypto';
import { documentCanonicalCopyRequestedV1 } from '@pm/contracts';
import { eq, sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import type { JobStatus } from '../../events/consumers/leased-job-store.js';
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
  readonly failureCode: string | null;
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
    .returning({ id: grtDocumentJobs.id });
  if (inserted.length === 0) {
    const existing = await readCanonicalCopy(tx, attachmentId);
    if (existing === undefined) {
      throw new Error(`The canonical copy job of attachment ${attachmentId} is not visible.`);
    }
    return { jobId: existing.jobId, created: false };
  }
  await outbox.emit(tx, documentCanonicalCopyRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
  });
  return { jobId, created: true };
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
  return job;
}
