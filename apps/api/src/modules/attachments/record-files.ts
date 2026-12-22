import { and, desc, eq } from 'drizzle-orm';
import { grtAttachments } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { AttachmentStatus } from './attachment-status.js';

/** What the record's own module needs to know about a file of one of its records. */
export interface RecordFile {
  readonly id: string;
  readonly status: AttachmentStatus;
  readonly sha256: string | null;
  readonly contentType: string;
}

/**
 * The files of a grant-protected record, newest first, read in the module's own transaction: the
 * caller's company sees them only while it holds a grant on the record.
 */
export async function findRecordFiles(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<RecordFile[]> {
  return tx
    .select({
      id: grtAttachments.id,
      status: grtAttachments.status,
      sha256: grtAttachments.sha256,
      contentType: grtAttachments.declaredContentType,
    })
    .from(grtAttachments)
    .where(and(eq(grtAttachments.recordType, recordType), eq(grtAttachments.recordId, recordId)))
    .orderBy(desc(grtAttachments.createdAt), desc(grtAttachments.id));
}
