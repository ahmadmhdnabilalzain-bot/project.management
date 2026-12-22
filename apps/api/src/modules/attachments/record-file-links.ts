import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import {
  attachmentContentDisposition,
  inlineContentDisposition,
  isViewable,
} from './attachment-filename.js';
import { isDownloadable } from './attachment-status.js';
import { assertOwnKey } from './attachment.storage.js';
import { callStorage } from './storage-call.js';

/** A short-lived link to one file, as the record's own module hands it out. */
export interface RecordFileLink {
  readonly url: string;
  readonly expiresAt: string;
  readonly filename: string;
  readonly contentType: string;
}

export type LinkDisposition = 'inline' | 'attachment';

/** A link a screen opens is used at once, so it lives no longer than this. */
const INLINE_TTL_SECONDS = 60;

/**
 * Links to the files of grant-protected records, for the module that decides which copy may be
 * fetched. Storage keys stay here. Only a file that passed the scan is linked, and only while the
 * caller's company holds a grant on its record.
 */
export class RecordFileLinks {
  constructor(
    private readonly storage: Pick<ObjectStorage, 'presignGet'>,
    private readonly ttlSeconds: number,
  ) {}

  async linkTo(
    tx: TenantTransaction,
    file: { recordType: string; recordId: string; fileId: string },
    disposition: LinkDisposition,
  ): Promise<RecordFileLink | undefined> {
    const [row] = await tx
      .select()
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.id, file.fileId),
          eq(grtAttachments.recordType, file.recordType),
          eq(grtAttachments.recordId, file.recordId),
        ),
      );
    if (row === undefined || !isDownloadable(row.status)) return undefined;
    assertOwnKey(row);
    const shown = disposition === 'inline' && isViewable(row.declaredContentType);
    const { url, expiresAt } = await callStorage(() =>
      this.storage.presignGet({
        key: row.storageKey,
        expiresInSeconds: shown ? Math.min(INLINE_TTL_SECONDS, this.ttlSeconds) : this.ttlSeconds,
        contentDisposition: shown
          ? inlineContentDisposition(row.originalFilename)
          : attachmentContentDisposition(row.originalFilename),
        // A saved file never echoes the stored type, so a browser cannot render it (T-19). A
        // shown one has to, and only types that run nothing are shown.
        responseContentType: shown ? row.declaredContentType : 'application/octet-stream',
      }),
    );
    return {
      url,
      expiresAt: expiresAt.toISOString(),
      filename: row.originalFilename,
      contentType: row.declaredContentType,
    };
  }
}
