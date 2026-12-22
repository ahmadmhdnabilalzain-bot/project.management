import { Inject, Injectable } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import { ReasonCode } from '@pm/policy';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { ObjectStorage, type PresignedRequest } from '../../platform/storage/index.js';
import {
  attachmentContentDisposition,
  normaliseContentType,
  normaliseFilename,
} from './attachment-filename.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { HashingSlots, underCompletionLease } from './attachment.completion-admission.js';
import { isDownloadable } from './attachment-status.js';
import {
  AttachmentContentTypeNotAllowedError,
  AttachmentFilenameInvalidError,
  AttachmentNotFoundError,
  AttachmentRecordInvalidError,
  AttachmentTooLargeError,
} from './attachment.errors.js';
import type { AttachmentCaller, AttachmentRecord, RecordReference } from './attachment.model.js';
import { AttachmentAccessPolicy, AttachmentRuntime } from './attachment.ports.js';
import { type Admission, AttachmentRepository, type RecordPage } from './attachment.repository.js';
import type { InstantPosition } from '../../platform/http/instant-cursor.js';
import { assertOwnKey, pendingKeyFor } from './attachment.storage.js';
import { UploadCompletion } from './attachment.upload-completion.js';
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

/**
 * Upload slots, upload confirmation, quarantine and downloads (ADR-0007).
 *
 * Storage keys ({@link pendingKeyFor}, `storedKeyFor`) name the tenant and are random, with no
 * filename and no content hash, so a key can never act as an existence oracle across or within tenants (D-16).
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
    @Inject(AttachmentScanService) private readonly scans: AttachmentScanService,
    @InjectPinoLogger(AttachmentService.name) private readonly logger: ServiceLogger,
  ) {
    this.hashing = new HashingSlots(config.attachments.maxConcurrentCompletions);
  }

  private readonly hashing: HashingSlots;

  /**
   * Issues an upload slot. `tx` is the transaction of the caller's idempotency claim, so the row
   * and the key commit or roll back together; without it the insert opens its own.
   */
  async requestUpload(
    caller: AttachmentCaller,
    request: UploadSlotRequest,
    tx?: TenantTransaction,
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
    await this.requireAttachable(caller, record, new AttachmentRecordInvalidError());

    const id = this.runtime.newId();
    const protectedFor = this.policy.isGrantProtected(record.recordType)
      ? caller.principal.orgId
      : undefined;
    const storageKey = pendingKeyFor(
      { ...caller, ...(protectedFor === undefined ? {} : { protectedFor }) },
      id,
    );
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
        ...(protectedFor === undefined ? {} : { protectedFor }),
        uploadedBy: caller.userId,
        originalFilename: filename,
        declaredContentType: contentType,
        sizeBytes: request.sizeBytes,
        status: 'pending_upload',
        storageKey,
        createdAt: this.runtime.now(),
      },
      this.runtime.now(),
      tx,
      protectedFor === undefined ? undefined : this.admissionOf(caller, record),
    );
    this.logger.info(
      { attachmentId: id, recordType: record.recordType, sizeBytes: request.sizeBytes },
      'Attachment upload slot issued',
    );
    return { attachment, upload };
  }

  /**
   * Confirms the uploader's bytes, quarantines a private copy of them ({@link UploadCompletion})
   * and has it scanned. Idempotent: confirming an attachment that is past `pending_upload` returns
   * it as it stands, except that a still-unscanned (`quarantined`) or `scan_failed` file is scanned
   * again, which is the retry path for a scanner outage.
   */
  async completeUpload(
    caller: AttachmentCaller,
    id: string,
    sha256: string,
  ): Promise<AttachmentRecord> {
    const attachment = await this.requireVisible(caller, id);
    await this.requireAttachable(caller, attachment, new AttachmentNotFoundError());
    if (attachment.uploadedBy !== caller.userId) {
      throw new AttachmentNotFoundError();
    }
    // Hashing and scanning both read the whole file, so both run inside the slot.
    if (attachment.status !== 'pending_upload') {
      return this.hashing.use(attachment.sizeBytes, () => this.scans.scan(attachment));
    }
    const { repository, runtime, logger } = this;
    // Asked again where the file joins the record: it may have been submitted since the slot.
    const admit =
      attachment.protectedFor === undefined ? undefined : this.admissionOf(caller, attachment);
    const completion = new UploadCompletion(repository, this.storage, runtime, logger);
    return this.hashing.use(attachment.sizeBytes, async () =>
      this.scans.scan(
        await underCompletionLease({ repository, runtime, logger }, attachment, (leased) =>
          completion.confirm(leased, sha256, admit),
        ),
      ),
    );
  }

  /**
   * The files of one record, newest first. A record the caller cannot read answers 404, whether
   * or not it exists.
   */
  async listForRecord(
    caller: AttachmentCaller,
    record: RecordReference,
    page: RecordPage,
  ): Promise<{ items: AttachmentRecord[]; next: InstantPosition | null }> {
    if (!(await this.policy.canView(caller, record))) {
      throw new AttachmentNotFoundError();
    }
    const rows = await this.repository.listByRecord(
      {
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        ...(this.policy.isGrantProtected(record.recordType)
          ? { protectedFor: caller.principal.orgId }
          : {}),
      },
      record,
      page,
    );
    const items = rows.slice(0, page.limit);
    const last = items.at(-1);
    return {
      items,
      next:
        rows.length > page.limit && last !== undefined ? { at: last.createdAt, id: last.id } : null,
    };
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

  /**
   * Adding a file needs a write action on the parent record (spec 01 3.3.1). A caller who sees the
   * record but may not add to it gets 403; one who cannot see it gets `hidden`, the same answer as
   * for a record that does not exist.
   */
  private async requireAttachable(
    caller: AttachmentCaller,
    { recordType, recordId }: RecordReference,
    hidden: Error,
  ): Promise<void> {
    const record = { recordType, recordId };
    if (await this.policy.canAttach(caller, record)) {
      return;
    }
    if (!(await this.policy.canView(caller, record))) {
      throw hidden;
    }
    // The guard never decides this case, so log it in the guard's shape: identifiers and reason only.
    this.logger.info(
      {
        principalId: caller.userId,
        permission: 'attachment:add',
        resourceType: 'attachment',
        resourceId: recordId,
        effect: 'deny',
        visibility: 'visible',
        reason: ReasonCode.NoGrant,
      },
      'Authorization decision',
    );
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      'You are not permitted to perform this action.',
    );
  }

  private admissionOf(caller: AttachmentCaller, record: RecordReference): Admission {
    return (tx) => this.policy.assertAdmits(tx, caller, record);
  }

  private async requireVisible(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    const attachment = await this.repository.findById(
      {
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        partyOrgId: caller.principal.orgId,
      },
      id,
    );
    if (attachment === undefined || !(await this.policy.canView(caller, attachment))) {
      throw new AttachmentNotFoundError();
    }
    assertOwnKey(attachment);
    return attachment;
  }
}
