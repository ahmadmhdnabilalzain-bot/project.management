import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import {
  attachmentContentDisposition,
  inlineContentDisposition,
  isViewable,
} from './attachment-filename.js';
import { readLinkSeconds } from './attachment-link-lifetime.js';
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

/** An object made from a record's file, as the module that made it names it. */
export interface DerivedObject {
  readonly key: string;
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

  /**
   * A link to an object made from a file, which only the job that made it names. The caller has
   * read that job under row security, in the same request; a key never comes from the client.
   */
  async linkToDerived(object: DerivedObject): Promise<{ url: string; expiresAt: string }> {
    const { url, expiresAt } = await callStorage(() =>
      this.storage.presignGet({
        key: object.key,
        expiresInSeconds: readLinkSeconds(this.ttlSeconds),
        contentDisposition: attachmentContentDisposition(object.filename),
        responseContentType: object.contentType,
      }),
    );
    return { url, expiresAt: expiresAt.toISOString() };
  }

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
        expiresInSeconds: readLinkSeconds(this.ttlSeconds),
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
