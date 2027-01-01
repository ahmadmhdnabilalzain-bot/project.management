import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, notInArray } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/index.js';
import { prvAttachments } from '../../platform/database/schema/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ObjectStorage, type PresignedRequest } from '../../platform/storage/index.js';
import { attachmentContentDisposition } from './attachment-filename.js';
import { readLinkSeconds } from './attachment-link-lifetime.js';
import { isDownloadable } from './attachment-status.js';
import { AttachmentNotFoundError } from './attachment.errors.js';
import { failureFields } from './attachment.log-fields.js';
import type { AttachmentRecord } from './attachment.model.js';
import { AttachmentRuntime } from './attachment.ports.js';
import { AttachmentRepository } from './attachment.repository.js';
import { assertOwnKey, pendingKeyFor } from './attachment.storage.js';
import { checkDeclaredFile, type DeclaredFile } from './declared-file.js';
import { callStorage } from './storage-call.js';
import { UploadPipeline } from './upload-pipeline.js';

/** One removal clears at most this many objects, so that no request waits on a backlog. */
const PURGE_BATCH = 20;

/** The company acting, and who in it: both from the verified session. */
export interface FileHolder {
  readonly tenantId: string;
  readonly ownerOrgId: string;
  readonly userId: string;
}

/** A record that keeps private files. The database knows the same list (P-PRVATT). */
export interface PrivateRecord {
  readonly recordType: 'company_document' | 'person_document';
  readonly recordId: string;
}

/**
 * Files on records one company keeps to itself (class PRV). The module of the record decides who
 * may do what, loads the record and then calls this: nothing here authorises. Behind it, row
 * security shows a row only to its company, and the database refuses a file on a record that
 * company does not hold. Only a clean file is ever served.
 *
 * The methods that take a transaction run in the caller's, which is bound to the company.
 */
@Injectable()
export class PrivateFiles {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachmentRepository) private readonly repository: AttachmentRepository,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(AttachmentRuntime) private readonly runtime: AttachmentRuntime,
    @Inject(UploadPipeline) private readonly pipeline: UploadPipeline,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectPinoLogger(PrivateFiles.name) private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
  ) {}

  async requestUpload(
    tx: TenantTransaction,
    holder: FileHolder,
    record: PrivateRecord,
    file: DeclaredFile,
  ): Promise<{ attachment: AttachmentRecord; upload: PresignedRequest }> {
    const { filename, contentType, sizeBytes } = checkDeclaredFile(this.config.attachments, file);
    const id = this.runtime.newId();
    const storageKey = pendingKeyFor(holder, id);
    // Presigning is local computation: do it before the insert so a failure leaves no orphan row.
    const upload = await callStorage(() =>
      this.storage.presignPut({
        key: storageKey,
        contentType,
        sizeBytes,
        expiresInSeconds: this.config.attachments.urlTtlSeconds,
      }),
    );
    const attachment = await this.repository.insert(
      {
        id,
        tenantId: holder.tenantId,
        ownerOrgId: holder.ownerOrgId,
        ...record,
        uploadedBy: holder.userId,
        originalFilename: filename,
        declaredContentType: contentType,
        sizeBytes,
        status: 'pending_upload',
        storageKey,
        createdAt: this.runtime.now(),
      },
      this.runtime.now(),
      tx,
    );
    this.logger.info(
      { attachmentId: id, recordType: record.recordType, sizeBytes },
      'Private upload slot issued',
    );
    return { attachment, upload };
  }

  /** Confirms the uploader's bytes and has them scanned. Opens its own transactions. */
  async complete(
    holder: FileHolder,
    record: PrivateRecord,
    id: string,
    sha256: string,
  ): Promise<AttachmentRecord> {
    const attachment = await this.repository.findById(holder, id);
    if (
      attachment?.recordType !== record.recordType ||
      attachment.recordId !== record.recordId ||
      attachment.uploadedBy !== holder.userId
    ) {
      throw new AttachmentNotFoundError();
    }
    assertOwnKey(attachment);
    return this.pipeline.completeAndScan(attachment, sha256);
  }

  /** The files of a record, oldest first, without the rejected and removed ones. */
  async list(tx: TenantTransaction, record: PrivateRecord): Promise<AttachmentRecord[]> {
    const rows = await tx
      .select()
      .from(prvAttachments)
      .where(and(of(record), notInArray(prvAttachments.status, ['rejected', 'deleted'])))
      .orderBy(asc(prvAttachments.createdAt), asc(prvAttachments.id));
    return rows;
  }

  /** A short-lived link to a clean file of this record; anything else is not there. */
  async link(
    tx: TenantTransaction,
    record: PrivateRecord,
    id: string,
  ): Promise<{ filename: string; download: PresignedRequest }> {
    const row = await this.find(tx, record, id);
    if (!isDownloadable(row.status)) throw new AttachmentNotFoundError();
    assertOwnKey(row);
    const download = await callStorage(() =>
      this.storage.presignGet({
        key: row.storageKey,
        expiresInSeconds: readLinkSeconds(this.config.attachments.urlTtlSeconds),
        contentDisposition: attachmentContentDisposition(row.originalFilename),
        // Never echo the stored type: a browser must not render user content (T-19).
        responseContentType: 'application/octet-stream',
      }),
    );
    return { filename: row.originalFilename, download };
  }

  /** Marks one file removed. The caller calls `purgeRemoved` once its transaction committed. */
  async remove(tx: TenantTransaction, record: PrivateRecord, id: string): Promise<void> {
    const row = await this.find(tx, record, id);
    await tx
      .update(prvAttachments)
      .set({
        status: 'deleted',
        refusalReason: null,
        updatedAt: this.runtime.now(),
        rowVersion: row.rowVersion + 1,
      })
      .where(eq(prvAttachments.id, id));
  }

  /**
   * Deletes the bytes of the company's removed files, whoever removed them: a command here, or the
   * database when a draft or a person is removed. Call it after the removal has committed. A
   * delete that fails leaves the row unmarked, so the next removal or the orphan sweep takes it.
   */
  async purgeRemoved({ tenantId, ownerOrgId }: FileHolder): Promise<void> {
    const removed = await this.database.withScope({ tenantId, partyOrgId: ownerOrgId }, (tx) =>
      tx
        .select({ id: prvAttachments.id, storageKey: prvAttachments.storageKey })
        .from(prvAttachments)
        .where(and(eq(prvAttachments.status, 'deleted'), isNull(prvAttachments.objectRemovedAt)))
        .limit(PURGE_BATCH),
    );
    for (const { id, storageKey } of removed) {
      try {
        await callStorage(() => this.storage.delete(storageKey));
        await this.repository.markObjectRemoved({ tenantId, ownerOrgId, id }, this.runtime.now());
      } catch (error) {
        // The file is already unreachable, so the request that removed it still succeeds.
        this.logger.warn(
          { attachmentId: id, ...failureFields(error) },
          'Could not delete the object of a removed private file yet',
        );
      }
    }
  }

  private async find(tx: TenantTransaction, record: PrivateRecord, id: string) {
    const [row] = await tx
      .select()
      .from(prvAttachments)
      .where(
        and(
          eq(prvAttachments.id, id),
          of(record),
          notInArray(prvAttachments.status, ['rejected', 'deleted']),
        ),
      )
      .for('update');
    if (row === undefined) throw new AttachmentNotFoundError();
    return row;
  }
}

const of = ({ recordType, recordId }: PrivateRecord) =>
  and(eq(prvAttachments.recordType, recordType), eq(prvAttachments.recordId, recordId));
