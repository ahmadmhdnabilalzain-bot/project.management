import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import {
  ObjectChangedError,
  ObjectStorage,
  type PresignedRequest,
} from '../../platform/storage/index.js';
import {
  attachmentContentDisposition,
  normaliseContentType,
  normaliseFilename,
} from './attachment-filename.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { isDownloadable, needsScan } from './attachment-status.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import {
  AttachmentContentTypeNotAllowedError,
  AttachmentFilenameInvalidError,
  AttachmentNotFoundError,
  AttachmentRecordInvalidError,
  AttachmentTooLargeError,
  AttachmentUploadContentMismatchError,
  AttachmentUploadIncompleteError,
} from './attachment.errors.js';
import type { AttachmentCaller, AttachmentRecord } from './attachment.model.js';
import {
  AttachmentAccessPolicy,
  AttachmentIdempotency,
  AttachmentRuntime,
} from './attachment.ports.js';
import { AttachmentRepository } from './attachment.repository.js';
import { callStorage } from './storage-call.js';

export interface UploadSlotRequest {
  readonly recordType: string;
  readonly recordId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface UploadSlot {
  readonly attachment: AttachmentRecord;
  readonly upload: PresignedRequest;
}

export interface DownloadLink {
  readonly filename: string;
  readonly download: PresignedRequest;
}

type ServiceLogger = Pick<PinoLogger, 'info' | 'warn'>;

/** Where an object lives while the client uploads it, and where the server keeps the verified copy. */
const PENDING_STAGE = 'pending';
const STORED_STAGE = 'stored';

/**
 * Upload slots, upload confirmation, quarantine and downloads (ADR-0007).
 *
 * Storage keys are `t/<tenantId>/<stage>/<uuid>`: tenant-prefixed, random, with no filename and
 * no content hash, so a key can never act as an existence oracle across or within tenants (D-16).
 * The client can only write to the `pending` key. On confirmation the server inspects that object,
 * copies exactly the inspected bytes (pinned by etag) to the `stored` key, deletes the pending
 * one, and has the scanner reach a verdict. Only `clean` files are ever served, and only through a
 * parent record the caller may read.
 */
@Injectable()
export class AttachmentService {
  constructor(
    @Inject(AttachmentRepository) private readonly repository: AttachmentRepository,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(AttachmentAccessPolicy) private readonly policy: AttachmentAccessPolicy,
    @Inject(AttachmentRuntime) private readonly runtime: AttachmentRuntime,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AttachmentTransitions) private readonly transitions: AttachmentTransitions,
    @Inject(AttachmentScanService) private readonly scans: AttachmentScanService,
    @Inject(AttachmentIdempotency) private readonly idempotency: AttachmentIdempotency,
    @InjectPinoLogger(AttachmentService.name) private readonly logger: ServiceLogger,
  ) {}

  requestUpload(
    caller: AttachmentCaller,
    request: UploadSlotRequest,
    idempotencyKey?: string,
  ): Promise<UploadSlot> {
    return this.idempotency.run(
      { tenantId: caller.tenantId, userId: caller.userId, operation: 'attachment.create' },
      idempotencyKey,
      () => this.issueSlot(caller, request),
    );
  }

  private async issueSlot(
    caller: AttachmentCaller,
    request: UploadSlotRequest,
  ): Promise<UploadSlot> {
    const contentType = normaliseContentType(request.contentType);
    if (
      contentType === undefined ||
      !this.config.attachments.allowedContentTypes.includes(contentType)
    ) {
      throw new AttachmentContentTypeNotAllowedError(request.contentType.slice(0, 100));
    }
    if (request.sizeBytes > this.config.attachments.maxSizeBytes) {
      throw new AttachmentTooLargeError(this.config.attachments.maxSizeBytes);
    }
    const filename = normaliseFilename(request.filename);
    if (filename === undefined) {
      throw new AttachmentFilenameInvalidError();
    }
    const record = { recordType: request.recordType, recordId: request.recordId };
    if (!(await this.policy.canAttach(caller, record))) {
      throw new AttachmentRecordInvalidError();
    }

    const id = this.runtime.newId();
    const storageKey = this.keyFor(caller.tenantId, PENDING_STAGE, id);
    // Presigning is local computation: do it before the insert so a failure leaves no orphan row.
    const upload = await callStorage(() =>
      this.storage.presignPut({
        key: storageKey,
        contentType,
        sizeBytes: request.sizeBytes,
        expiresInSeconds: this.config.attachments.urlTtlSeconds,
      }),
    );
    const attachment = await this.repository.insert(
      {
        id,
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        ...record,
        uploadedBy: caller.userId,
        originalFilename: filename,
        declaredContentType: contentType,
        sizeBytes: request.sizeBytes,
        status: 'pending_upload',
        storageKey,
        createdAt: this.runtime.now(),
      },
      this.runtime.now(),
    );
    this.logger.info(
      { attachmentId: id, recordType: record.recordType, sizeBytes: request.sizeBytes },
      'Attachment upload slot issued',
    );
    return { attachment, upload };
  }

  /**
   * Confirms the upload. Idempotent: confirming an attachment that is past `pending_upload` returns
   * it as it stands, except that a still-unscanned (`quarantined`) or `scan_failed` file is scanned
   * again, which is the retry path for a scanner outage.
   */
  async completeUpload(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    const attachment = await this.requireVisible(caller, id);
    if (attachment.uploadedBy !== caller.userId) {
      throw new AttachmentNotFoundError();
    }
    if (needsScan(attachment.status)) {
      return this.scans.scan(attachment);
    }
    if (attachment.status !== 'pending_upload') {
      return attachment;
    }

    const inspected = await callStorage(() => this.storage.head(attachment.storageKey));
    if (inspected === undefined) {
      throw new AttachmentUploadIncompleteError();
    }
    const matchesDeclaration =
      inspected.sizeBytes === attachment.sizeBytes &&
      normaliseContentType(inspected.contentType ?? '') === attachment.declaredContentType;
    if (!matchesDeclaration) {
      return this.rejectPending(attachment, 'declaration_mismatch');
    }

    const storedKey = this.keyFor(caller.tenantId, STORED_STAGE, attachment.id);
    try {
      await callStorage(() =>
        this.storage.copy({
          sourceKey: attachment.storageKey,
          destinationKey: storedKey,
          expectedSourceEtag: inspected.etag,
        }),
      );
    } catch (error) {
      if (error instanceof ObjectChangedError) {
        return this.rejectPending(attachment, 'changed_after_inspection');
      }
      throw error;
    }
    await callStorage(() => this.storage.delete(attachment.storageKey));

    const quarantined = await this.transitions.moveTo(attachment, 'quarantined', {
      storageKey: storedKey,
    });
    this.logger.info({ attachmentId: id }, 'Attachment upload confirmed');
    return this.scans.scan(quarantined);
  }

  /** Metadata for one attachment; hidden and missing attachments are both 404 (D-04). */
  getAttachment(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    return this.requireVisible(caller, id);
  }

  /** A short-lived link to a clean file. Anything not clean (including infected) is reported as not found. */
  async requestDownload(caller: AttachmentCaller, id: string): Promise<DownloadLink> {
    const attachment = await this.requireVisible(caller, id);
    if (!isDownloadable(attachment.status)) {
      throw new AttachmentNotFoundError();
    }
    const download = await callStorage(() =>
      this.storage.presignGet({
        key: attachment.storageKey,
        expiresInSeconds: this.config.attachments.urlTtlSeconds,
        contentDisposition: attachmentContentDisposition(attachment.originalFilename),
        // Never echo the stored type: a browser must not render user content (T-19).
        responseContentType: 'application/octet-stream',
      }),
    );
    this.logger.info({ attachmentId: id }, 'Attachment download link issued');
    return { filename: attachment.originalFilename, download };
  }

  private async requireVisible(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    const attachment = await this.repository.findById(
      { tenantId: caller.tenantId, projectId: caller.projectId },
      id,
    );
    if (attachment === undefined || !(await this.policy.canView(caller, attachment))) {
      throw new AttachmentNotFoundError();
    }
    return attachment;
  }

  /** Deletes the client-writable object, then records the rejection. Retry-safe: a failed delete leaves the row pending. */
  private async rejectPending(attachment: AttachmentRecord, reason: string): Promise<never> {
    await callStorage(() => this.storage.delete(attachment.storageKey));
    await this.transitions.moveTo(attachment, 'rejected');
    this.logger.warn(
      { attachmentId: attachment.id, reason, declaredSizeBytes: attachment.sizeBytes },
      'Attachment upload rejected',
    );
    throw new AttachmentUploadContentMismatchError();
  }

  private keyFor(tenantId: string, stage: string, id: string): string {
    return `t/${tenantId}/${stage}/${id}`;
  }
}
