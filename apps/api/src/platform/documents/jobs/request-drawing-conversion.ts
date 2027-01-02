import { randomUUID } from 'node:crypto';
import { documentDrawingConversionRequestedV1 } from '@pm/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import { grtConversionJobs } from './conversion-job.schema.js';

export const DXF_CONTENT_TYPE = 'image/vnd.dxf';

/** A scanned DXF on a grant-protected record, and the company that added it. */
export interface DrawingConversionRequest {
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly attachmentId: string;
  readonly orgId: string;
  readonly sourceSha256: string;
}

/**
 * Asks for the PDF of a drawing file, in the caller's transaction, which is scoped to the company
 * that added it. The job and its event exist if and only if that transaction commits. Asking again
 * for the same file changes nothing.
 */
export async function requestDrawingConversion(
  tx: TenantTransaction,
  outbox: Outbox,
  request: DrawingConversionRequest,
): Promise<string> {
  const { projectId, orgId, attachmentId } = request;
  const jobId = randomUUID();
  const inserted = await tx
    .insert(grtConversionJobs)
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
    .onConflictDoNothing({ target: grtConversionJobs.attachmentId })
    .returning({ id: grtConversionJobs.id });
  if (inserted.length === 0) {
    const existing = await readDrawingConversion(tx, attachmentId);
    if (existing === undefined) {
      throw new Error(`The conversion job of attachment ${attachmentId} is not visible.`);
    }
    return existing.jobId;
  }
  await outbox.emit(tx, documentDrawingConversionRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
  });
  return jobId;
}

/** The state of a file's conversion as the caller's company may see it. */
/** The converted file of each of `attachmentIds` whose conversion succeeded, by source file. */
export async function convertedFilesOf(
  tx: TenantTransaction,
  attachmentIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (attachmentIds.length === 0) return new Map();
  const jobs = await tx
    .select({
      source: grtConversionJobs.attachmentId,
      result: grtConversionJobs.resultAttachmentId,
    })
    .from(grtConversionJobs)
    .where(
      and(
        inArray(grtConversionJobs.attachmentId, [...attachmentIds]),
        eq(grtConversionJobs.status, 'succeeded'),
      ),
    );
  return new Map(jobs.flatMap(({ source, result }) => (result === null ? [] : [[source, result]])));
}

export async function readDrawingConversion(tx: TenantTransaction, attachmentId: string) {
  const [job] = await tx
    .select({
      jobId: grtConversionJobs.id,
      status: grtConversionJobs.status,
      failureCode: grtConversionJobs.failureCode,
      report: grtConversionJobs.report,
      requestedOrgId: grtConversionJobs.requestedOrgId,
      confirmedBy: grtConversionJobs.confirmedBy,
      confirmedAt: grtConversionJobs.confirmedAt,
      resultAttachmentId: grtConversionJobs.resultAttachmentId,
      resultSha256: grtConversionJobs.resultSha256,
    })
    .from(grtConversionJobs)
    .where(eq(grtConversionJobs.attachmentId, attachmentId));
  return job;
}

export type DrawingConversion = NonNullable<Awaited<ReturnType<typeof readDrawingConversion>>>;

/** Notes who compared the PDF with the drawing. Row security allows the uploading company only. */
export async function confirmDrawingConversion(
  tx: TenantTransaction,
  jobId: string,
  userId: string,
): Promise<void> {
  await tx
    .update(grtConversionJobs)
    .set({ confirmedBy: userId, confirmedAt: sql`now()` })
    .where(eq(grtConversionJobs.id, jobId));
}
