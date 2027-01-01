/**
 * The file a revision shows, for its page and for search alike: the newest one while it is work in
 * progress, the pinned one once issued. An archived revision has none to give.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  DXF_CONTENT_TYPE,
  readDrawingConversion,
} from '../../../platform/documents/jobs/request-drawing-conversion.js';
import { findRecordFiles, type RecordFile } from '../../attachments/record-files.js';
import { revisionFile } from './drawing-rules.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';

export async function currentFileOf(
  tx: TenantTransaction,
  revision: {
    readonly id: string;
    readonly container: string;
    readonly attachmentId: string | null;
  },
): Promise<RecordFile | undefined> {
  if (revision.container === 'archived') return undefined;
  const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
  let fileId = revision.attachmentId;
  if (revision.container === 'wip') {
    const newest = revisionFile(files);
    fileId = newest.state === 'ready' ? newest.id : null;
  }
  return files.find((file) => file.id === fileId);
}

/** What is shown for a file: the PDF made of a drawing file, once there is one. */
export async function shownFileOf(tx: TenantTransaction, file: RecordFile): Promise<RecordFile> {
  if (file.contentType !== DXF_CONTENT_TYPE) return file;
  const job = await readDrawingConversion(tx, file.id);
  if (job?.status !== 'succeeded' || job.resultAttachmentId === null) return file;
  return { ...file, id: job.resultAttachmentId, contentType: 'application/pdf' };
}
