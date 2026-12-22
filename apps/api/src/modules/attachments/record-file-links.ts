import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import { attachmentContentDisposition } from './attachment-filename.js';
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
    const { url, expiresAt } = await callStorage(() =>
      this.storage.presignGet({
        key: row.storageKey,
        expiresInSeconds: this.ttlSeconds,
        contentDisposition: attachmentContentDisposition(row.originalFilename),
        // Never echo the stored type: a browser must not render user content (T-19).
        responseContentType: 'application/octet-stream',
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
