import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { ObjectStorage, type PresignedRequest } from '../../platform/storage/index.js';
import {
  attachmentContentDisposition,
  normaliseContentType,
  normaliseFilename,
} from './attachment-filename.js';
import { HashingSlots, underCompletionLease } from './attachment.completion-admission.js';
import { assertTransition, type AttachmentStatus, isDownloadable } from './attachment-status.js';
import {
  AttachmentConcurrentChangeError,
  AttachmentContentTypeNotAllowedError,
  AttachmentFilenameInvalidError,
  AttachmentNotFoundError,
  AttachmentOperationNotAllowedError,
  AttachmentRecordInvalidError,
  AttachmentTooLargeError,
} from './attachment.errors.js';
import type { AttachmentCaller, AttachmentRecord } from './attachment.model.js';
import { AttachmentAccessPolicy, AttachmentRuntime } from './attachment.ports.js';
import { AttachmentRepository } from './attachment.repository.js';
import {
  type AttachmentLogger,
  callStorage,
  pendingKeyFor,
  statusChange,
  assertOwnKey,
} from './attachment.storage.js';
import { UploadCompletion } from './attachment.upload-completion.js';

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

/**
 * Upload slots, upload confirmation, quarantine and downloads (ADR-0007, slice 1).
 *
 * Storage keys are `pending/<tenantId>/<uuid>` and `t/<tenantId>/stored/<uuid>`: random, naming
 * their tenant, with no filename and no content hash, so a key can never act as an existence oracle across or within tenants (D-16).
 * The client can only write to the `pending` key. What is served is a `stored` copy under a key
 * made fresh for each confirmation attempt, checked against the uploader's SHA-256, so neither a
 * still-valid presigned URL nor another attempt can change it after the check.
 */
@Injectable()
export class AttachmentService {
  /** One per service, so one per process. */
  private readonly hashing: HashingSlots;

  constructor(
    @Inject(AttachmentRepository) private readonly repository: AttachmentRepository,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(AttachmentAccessPolicy) private readonly policy: AttachmentAccessPolicy,
    @Inject(AttachmentRuntime) private readonly runtime: AttachmentRuntime,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectPinoLogger(AttachmentService.name) private readonly logger: AttachmentLogger,
  ) {
    this.hashing = new HashingSlots(config.attachments.maxConcurrentCompletions);
  }

  async requestUpload(caller: AttachmentCaller, request: UploadSlotRequest): Promise<UploadSlot> {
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
    const storageKey = pendingKeyFor(caller.tenantId, id);
    // Presigning is local computation: do it before the insert so a failure leaves no orphan row.
    const upload = await this.presignUpload(storageKey, contentType, request.sizeBytes);
    const attachment = await this.repository.insert(
      {
        id,
        tenantId: caller.tenantId,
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
   * Confirms the uploader's bytes and quarantines a private copy of them ({@link UploadCompletion}).
   * Idempotent: confirming an attachment that is already past `pending_upload` returns it unchanged.
   */
  async completeUpload(
    caller: AttachmentCaller,
    id: string,
    sha256: string,
  ): Promise<AttachmentRecord> {
    const attachment = await this.requireVisible(caller, id);
    if (attachment.uploadedBy !== caller.userId) {
      throw new AttachmentNotFoundError();
    }
    if (attachment.status !== 'pending_upload') {
      return attachment;
    }
    const { repository, runtime, logger } = this;
    const completion = new UploadCompletion(repository, this.storage, runtime, logger);
    return this.hashing.use(attachment.sizeBytes, () =>
      underCompletionLease({ repository, runtime, logger }, attachment, (leased) =>
        completion.confirm(leased, sha256),
      ),
    );
  }

  /** Metadata for one attachment; hidden and missing attachments are both 404 (D-04). */
  getAttachment(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    return this.requireVisible(caller, id);
  }

  /** A short-lived link to a clean file. Anything not yet clean is reported as not found. */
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

  /**
   * Development shortcut that stands in for the malware scan (slice 2). Refused unless
   * `DEPLOYMENT_PROFILE=local`, so no deployed environment can skip scanning.
   */
  async markCleanForLocalDevelopment(
    caller: AttachmentCaller,
    id: string,
  ): Promise<AttachmentRecord> {
    if (this.config.deploymentProfile !== 'local') {
      throw new AttachmentOperationNotAllowedError();
    }
    const attachment = await this.requireVisible(caller, id);
    const updated = await this.moveTo(attachment, 'clean');
    this.logger.warn(
      { attachmentId: id },
      'Attachment marked clean without a scan (local profile)',
    );
    return updated;
  }

  private async requireVisible(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    const attachment = await this.repository.findById(caller.tenantId, id);
    if (attachment === undefined || !(await this.policy.canView(caller, attachment))) {
      throw new AttachmentNotFoundError();
    }
    assertOwnKey(attachment);
    return attachment;
  }

  private async moveTo(
    attachment: AttachmentRecord,
    to: AttachmentStatus,
  ): Promise<AttachmentRecord> {
    assertTransition(attachment.status, to);
    const updated = await this.repository.transition(
      statusChange(attachment, to, this.runtime.now()),
    );
    if (updated !== undefined) {
      return updated;
    }
    // A concurrent request moved the row first. If it got where we wanted, that is success.
    const current = await this.repository.findById(attachment.tenantId, attachment.id);
    if (current?.status === to) {
      return current;
    }
    throw new AttachmentConcurrentChangeError();
  }

  private presignUpload(
    key: string,
    contentType: string,
    sizeBytes: number,
  ): Promise<PresignedRequest> {
    return callStorage(() =>
      this.storage.presignPut({
        key,
        contentType,
        sizeBytes,
        expiresInSeconds: this.config.attachments.urlTtlSeconds,
      }),
    );
  }
}
