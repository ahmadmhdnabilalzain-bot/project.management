/** The files a drawing's page shows, for search and for reading a specification book. */
import type { ReadableFiles } from '../../../platform/documents/jobs/file-text.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { currentFilesOf, shownFilesOf } from './current-file.js';

/** Of each revision, only the file the drawing's page shows. */
export async function shownDrawingFiles(
  tx: TenantTransaction,
  revisions: readonly {
    readonly id: string;
    readonly revisionId: string;
    readonly container: string;
    readonly attachmentId: string | null;
  }[],
): Promise<ReadableFiles[]> {
  const current = await currentFilesOf(
    tx,
    revisions.map(({ revisionId, container, attachmentId }) => ({
      id: revisionId,
      container,
      attachmentId,
    })),
  );
  const shownAs = await shownFilesOf(tx, [...current.values()]);
  return revisions.flatMap(({ id, revisionId }) => {
    const file = current.get(revisionId);
    return file ? [{ recordId: revisionId, parentId: id, fileId: shownAs(file).id }] : [];
  });
}
