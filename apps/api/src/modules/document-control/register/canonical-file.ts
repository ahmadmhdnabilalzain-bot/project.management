/**
 * The canonical copy of a drawing revision's file: what is shown, printed and stamped. One place
 * says which file that is, so that a stamp is placed on the very bytes the print copy is made of.
 */
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  readCanonicalCopy,
  requestCanonicalCopy,
} from '../../../platform/documents/jobs/request-canonical-copy.js';
import { readDrawingConversion } from '../../../platform/documents/jobs/request-drawing-conversion.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../../platform/storage/index.js';
import { assertOwnKey } from '../../attachments/attachment.storage.js';
import { callStorage } from '../../attachments/storage-call.js';
import { printUnavailable } from './drawing.errors.js';
import type { RevisionRow } from './drawing.repository.js';
import type { DrawingCaller } from './drawing.service.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';

/** A larger drawing is not read into the API process. */
const MAX_DRAWING_BYTES = 100 * 1024 * 1024;

export interface CanonicalFile {
  readonly storageKey: string;
  readonly sha256: string;
}

/**
 * `undefined` while the copy is being made. A revision from before copies were made has none: its
 * own company asks for one by opening it for printing or stamping. The caller commits either way.
 */
export async function canonicalFileOf(
  tx: TenantTransaction,
  outbox: Outbox,
  caller: DrawingCaller,
  revision: RevisionRow,
): Promise<CanonicalFile | undefined> {
  const { attachmentId, ownerOrgId, id, projectId } = revision;
  if (attachmentId === null) throw printUnavailable('This revision has no file.');
  // The PDF made from a drawing file is our own: it is used as it is.
  const converted = await readDrawingConversion(tx, attachmentId);
  const job = converted ?? (await readCanonicalCopy(tx, attachmentId));
  if (job?.status === 'succeeded' && job.resultAttachmentId !== null) {
    const [file] = await tx
      .select()
      .from(grtAttachments)
      .where(and(eq(grtAttachments.id, job.resultAttachmentId), eq(grtAttachments.recordId, id)));
    if (file?.status !== 'clean' || file.sha256 === null) {
      throw printUnavailable('The print copy of this file was removed.');
    }
    assertOwnKey(file);
    return { storageKey: file.storageKey, sha256: file.sha256 };
  }
  if (job?.status === 'failed') {
    throw printUnavailable('No print copy can be made of this file. Ask for a new revision.');
  }
  if (job !== undefined) return undefined;
  const [upload] = await tx
    .select()
    .from(grtAttachments)
    .where(eq(grtAttachments.id, attachmentId));
  const printable =
    upload?.status === 'clean' &&
    upload.declaredContentType === 'application/pdf' &&
    upload.sha256 !== null;
  if (!printable) throw printUnavailable('Only a PDF drawing can be printed with its mark.');
  if (ownerOrgId !== caller.orgId) {
    throw printUnavailable(
      'No print copy of this file exists yet. The company that issued it makes one by printing.',
    );
  }
  await requestCanonicalCopy(tx, outbox, {
    projectId,
    recordType: DRAWING_REVISION_RECORD_TYPE,
    recordId: id,
    attachmentId,
    orgId: caller.orgId,
    sourceSha256: upload.sha256 ?? '',
  });
  return undefined;
}

/** The bytes, checked against the recorded hash. */
export async function readCanonicalBytes(
  storage: Pick<ObjectStorage, 'readBytes'>,
  { storageKey, sha256 }: CanonicalFile,
): Promise<Uint8Array> {
  const bytes = await callStorage(async () => {
    try {
      return await storage.readBytes(storageKey, MAX_DRAWING_BYTES);
    } catch (error) {
      if (error instanceof ObjectTooLargeError) {
        throw printUnavailable('This drawing is too large to mark for printing.');
      }
      throw error;
    }
  });
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('The stored print copy does not match its hash.');
  }
  return bytes;
}
