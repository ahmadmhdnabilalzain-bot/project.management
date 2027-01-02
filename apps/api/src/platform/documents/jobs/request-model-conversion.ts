import { randomUUID } from 'node:crypto';
import { documentModelConversionRequestedV1 } from '@pm/contracts';
import { eq, sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import { grtModelJobs } from './model-job.schema.js';

/** The media type an IFC file is uploaded as (ISO 10303-21, the STEP text form). */
export const IFC_CONTENT_TYPE = 'application/x-step';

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

/** The state of a file's model as the caller's company may see it. */
export async function readModelJob(tx: TenantTransaction, attachmentId: string) {
  const [job] = await tx
    .select({
      jobId: grtModelJobs.id,
      status: grtModelJobs.status,
      failureCode: grtModelJobs.failureCode,
      manifest: grtModelJobs.manifest,
      partKeys: grtModelJobs.partKeys,
    })
    .from(grtModelJobs)
    .where(eq(grtModelJobs.attachmentId, attachmentId));
  return job;
}
