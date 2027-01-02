import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { attachments, grtAttachments } from '../../platform/database/schema/index.js';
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
 * A record's files are the ones people added. What the platform made of one (the canonical copy)
 * is no second file: the record's module reaches it by its id.
 */
export const addedByPeople = eq(grtAttachments.origin, 'uploaded');

/**
 * The files of a grant-protected record, newest first, read in the module's own transaction: the
 * caller's company sees them only while it holds a grant on the record.
 */
export async function findRecordFiles(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<RecordFile[]> {
  return (await findFilesOfRecords(tx, recordType, [recordId])).get(recordId) ?? [];
}

/** The same for many records at once, by record. */
export async function findFilesOfRecords(
  tx: TenantTransaction,
  recordType: string,
  recordIds: readonly string[],
): Promise<ReadonlyMap<string, RecordFile[]>> {
  const files = new Map<string, RecordFile[]>();
  if (recordIds.length === 0) return files;
  const rows = await tx
    .select({
      recordId: grtAttachments.recordId,
      id: grtAttachments.id,
      status: grtAttachments.status,
      sha256: grtAttachments.sha256,
      contentType: grtAttachments.declaredContentType,
    })
    .from(grtAttachments)
    .where(
      and(
        eq(grtAttachments.recordType, recordType),
        inArray(grtAttachments.recordId, [...recordIds]),
        addedByPeople,
      ),
    )
    .orderBy(desc(grtAttachments.createdAt), desc(grtAttachments.id));
  for (const { recordId, ...file } of rows) {
    const held = files.get(recordId);
    if (held) held.push(file);
    else files.set(recordId, [file]);
  }
  return files;
}

/** Who added each file of a shared (`WSH`) record, for a module that names the company. */
export async function findSharedRecordUploaders(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<{ readonly id: string; readonly uploadedBy: string }[]> {
  return tx
    .select({ id: attachments.id, uploadedBy: attachments.uploadedBy })
    .from(attachments)
    .where(and(eq(attachments.recordType, recordType), eq(attachments.recordId, recordId)))
    .orderBy(attachments.createdAt, attachments.id);
}

/**
 * Where one file that a person added is stored, for a job that reads it. Seen, like the rest, only
 * with a grant on the record.
 */
export async function findStoredFile(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
  fileId: string,
) {
  const [found] = await tx
    .select({
      status: grtAttachments.status,
      sha256: grtAttachments.sha256,
      storageKey: grtAttachments.storageKey,
      contentType: grtAttachments.declaredContentType,
    })
    .from(grtAttachments)
    .where(
      and(
        eq(grtAttachments.id, fileId),
        eq(grtAttachments.recordType, recordType),
        eq(grtAttachments.recordId, recordId),
        addedByPeople,
      ),
    );
  return found;
}

/** The files of a shared (`WSH`) record, with what a module needs to accept one as evidence. */
export async function findSharedRecordFiles(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<
  {
    readonly id: string;
    readonly status: AttachmentStatus;
    readonly name: string;
    readonly sizeBytes: number;
  }[]
> {
  return tx
    .select({
      id: attachments.id,
      status: attachments.status,
      name: attachments.originalFilename,
      sizeBytes: attachments.sizeBytes,
    })
    .from(attachments)
    .where(and(eq(attachments.recordType, recordType), eq(attachments.recordId, recordId)))
    .orderBy(attachments.createdAt, attachments.id);
}

/** The images of a shared (`WSH`) record, with who added each and when. */
export async function findSharedRecordPhotos(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<
  { readonly status: AttachmentStatus; readonly uploadedBy: string; readonly createdAt: Date }[]
> {
  return tx
    .select({
      status: attachments.status,
      uploadedBy: attachments.uploadedBy,
      createdAt: attachments.createdAt,
    })
    .from(attachments)
    .where(
      and(
        eq(attachments.recordType, recordType),
        eq(attachments.recordId, recordId),
        like(attachments.declaredContentType, 'image/%'),
      ),
    );
}
