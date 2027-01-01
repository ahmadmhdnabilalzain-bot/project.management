/**
 * The file a revision shows, for its page and for search alike: the newest one while it is work in
 * progress, the pinned one once issued. An archived revision has none to give.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  convertedFilesOf,
  DXF_CONTENT_TYPE,
} from '../../../platform/documents/jobs/request-drawing-conversion.js';
import { findFilesOfRecords, type RecordFile } from '../../attachments/record-files.js';
import { revisionFile } from './drawing-rules.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';

interface ShowingRevision {
  readonly id: string;
  readonly container: string;
  readonly attachmentId: string | null;
}

/** The file of each revision that has one to show, by revision. */
export async function currentFilesOf(
  tx: TenantTransaction,
  revisions: readonly ShowingRevision[],
): Promise<ReadonlyMap<string, RecordFile>> {
  const shown = revisions.filter((revision) => revision.container !== 'archived');
  const files = await findFilesOfRecords(
    tx,
    DRAWING_REVISION_RECORD_TYPE,
    shown.map((revision) => revision.id),
  );
  const current = new Map<string, RecordFile>();
  for (const { id, container, attachmentId } of shown) {
    const held = files.get(id) ?? [];
    let fileId = attachmentId;
    if (container === 'wip') {
      const newest = revisionFile(held);
      fileId = newest.state === 'ready' ? newest.id : null;
    }
    const file = held.find((one) => one.id === fileId);
    if (file) current.set(id, file);
  }
  return current;
}

export async function currentFileOf(
  tx: TenantTransaction,
  revision: ShowingRevision,
): Promise<RecordFile | undefined> {
  return (await currentFilesOf(tx, [revision])).get(revision.id);
}

/** What is shown for each file: the PDF made of a drawing file, once there is one. */
export async function shownFilesOf(
  tx: TenantTransaction,
  files: readonly RecordFile[],
): Promise<(file: RecordFile) => RecordFile> {
  const converted = await convertedFilesOf(
    tx,
    files.filter((file) => file.contentType === DXF_CONTENT_TYPE).map((file) => file.id),
  );
  return (file) => {
    const id = converted.get(file.id);
    return id === undefined ? file : { ...file, id, contentType: 'application/pdf' };
  };
}

export async function shownFileOf(tx: TenantTransaction, file: RecordFile): Promise<RecordFile> {
  return (await shownFilesOf(tx, [file]))(file);
}
