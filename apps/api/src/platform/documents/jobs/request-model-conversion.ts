import { randomUUID } from 'node:crypto';
import { documentModelConversionRequestedV1 } from '@pm/contracts';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import { grtModelJobs } from './model-job.schema.js';

/** The media type an IFC file is uploaded as (ISO 10303-21, the STEP text form). */
export const IFC_CONTENT_TYPE = 'application/x-step';

/**
 * How often one file is converted at all: the first time and what its company asks for again. A
 * conversion takes minutes and much memory, and a file that fails five times will not be made.
 */
export const MAX_MODEL_REQUESTS = 5;

/** A scanned IFC file on a grant-protected record, and the company that added it. */
export interface ModelConversionRequest {
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly attachmentId: string;
  readonly orgId: string;
  readonly sourceSha256: string;
}

/**
 * Asks for the parts of a model, in the caller's transaction, which is scoped to the company that
 * added the file. The job and its event exist if and only if that transaction commits. Asking
 * again for the same file changes nothing.
 */
export async function requestModelConversion(
  tx: TenantTransaction,
  outbox: Outbox,
  request: ModelConversionRequest,
): Promise<string> {
  const { projectId, orgId, attachmentId } = request;
  const jobId = randomUUID();
  const inserted = await tx
    .insert(grtModelJobs)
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
    .onConflictDoNothing({ target: grtModelJobs.attachmentId })
    .returning({ id: grtModelJobs.id });
  if (inserted.length === 0) {
    const existing = await readModelJob(tx, attachmentId);
    if (existing === undefined) {
      throw new Error(`The model job of attachment ${attachmentId} is not visible.`);
    }
    return existing.jobId;
  }
  await outbox.emit(tx, documentModelConversionRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
  });
  return jobId;
}

/**
 * Puts a job that ended back in the queue, in the transaction of the company whose file it is: the
 * parts of a failed attempt, or ones lost with a restore, are made again. The old parts are then
 * named by no job, and the orphan sweep removes them. `false` when there is nothing to do: the
 * model is being prepared, or it was asked for too often.
 */
export async function askForModelAgain(
  tx: TenantTransaction,
  outbox: Outbox,
  ask: { readonly projectId: string; readonly attachmentId: string; readonly orgId: string },
): Promise<boolean> {
  const { requests } = grtModelJobs;
  const [job] = await tx
    .update(grtModelJobs)
    .set({
      status: 'queued',
      failureCode: null,
      leaseToken: null,
      leaseUntil: null,
      expiredLeases: 0,
      manifest: null,
      partKeys: null,
      requests: sql`${requests} + 1`,
    })
    .where(
      and(
        eq(grtModelJobs.attachmentId, ask.attachmentId),
        inArray(grtModelJobs.status, ['succeeded', 'failed']),
        lt(requests, MAX_MODEL_REQUESTS),
      ),
    )
    .returning({ jobId: grtModelJobs.id, requests });
  if (job === undefined) return false;
  await outbox.emit(tx, documentModelConversionRequestedV1, {
    aggregateId: job.jobId,
    aggregateVersion: job.requests,
    projectId: ask.projectId,
    actor: { type: 'organisation', id: ask.orgId },
    payload: { job_id: job.jobId, attachment_id: ask.attachmentId, org_id: ask.orgId },
  });
  return true;
}

/** Whether a record has a converted model that the caller's company may see. */
export async function hasModelOfRecord(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: grtModelJobs.id })
    .from(grtModelJobs)
    .where(
      and(
        eq(grtModelJobs.recordType, recordType),
        eq(grtModelJobs.recordId, recordId),
        eq(grtModelJobs.status, 'succeeded'),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The state of a file's model as the caller's company may see it. */
export async function readModelJob(tx: TenantTransaction, attachmentId: string) {
  const [job] = await tx
    .select({
      jobId: grtModelJobs.id,
      status: grtModelJobs.status,
      failureCode: grtModelJobs.failureCode,
      manifest: grtModelJobs.manifest,
      partKeys: grtModelJobs.partKeys,
      requests: grtModelJobs.requests,
    })
    .from(grtModelJobs)
    .where(eq(grtModelJobs.attachmentId, attachmentId));
  return job;
}
