import { eq, and, inArray, ne, sql } from 'drizzle-orm';
import { grtConversionJobs } from '../../platform/documents/jobs/conversion-job.schema.js';
import { grtDocumentJobs } from '../../platform/documents/jobs/document-job.schema.js';
import { grtAttachments } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { UncheckedObject } from './retired-objects.js';

/** A stored file in one of these states was never proven clean. */
const UNCHECKED: ReadonlySet<string> = new Set(['quarantined', 'scan_failed', 'infected']);

/**
 * Closes an upload of a grant-protected record from any state, and the copies made of it: a copy
 * left behind could still be fetched by its id. The new row version makes a confirmation or a scan
 * that is still running miss the row, so neither brings the file back. Returns the object to delete
 * if the upload never passed its scan.
 */
export async function retireUpload(
  tx: TenantTransaction,
  attachmentId: string,
): Promise<UncheckedObject[]> {
  // Locked first: a copy job that is recording holds the source, so its copy is found below.
  const [source] = await tx
    .select({ status: grtAttachments.status, storageKey: grtAttachments.storageKey })
    .from(grtAttachments)
    .where(eq(grtAttachments.id, attachmentId))
    .for('update');
  const copies = [
    ...(await tx
      .select({ id: grtDocumentJobs.resultAttachmentId })
      .from(grtDocumentJobs)
      .where(eq(grtDocumentJobs.attachmentId, attachmentId))),
    // And the PDF made of a drawing file.
    ...(await tx
      .select({ id: grtConversionJobs.resultAttachmentId })
      .from(grtConversionJobs)
      .where(eq(grtConversionJobs.attachmentId, attachmentId))),
  ];
  const ids = [attachmentId, ...copies.flatMap(({ id }) => (id === null ? [] : [id]))];
  await tx
    .update(grtAttachments)
    .set({
      status: 'deleted',
      completionLeaseUntil: null,
      updatedAt: sql`now()`,
      rowVersion: sql`${grtAttachments.rowVersion} + 1`,
    })
    .where(and(inArray(grtAttachments.id, ids), ne(grtAttachments.status, 'deleted')));
  return source !== undefined && UNCHECKED.has(source.status)
    ? [{ attachmentId, storageKey: source.storageKey }]
    : [];
}
