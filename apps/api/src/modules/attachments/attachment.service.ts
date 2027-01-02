import { Inject, Injectable } from '@nestjs/common';
import { type ModuleSwitches, PROBLEM_CODES, MEDIA_LIMITS, mediaKindOf } from '@pm/contracts';
import { ReasonCode } from '@pm/policy';
import { ModuleDisabledError } from '../../platform/modules/module-disabled.error.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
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
import { readLinkSeconds } from './attachment-link-lifetime.js';
import { isDownloadable } from './attachment-status.js';
import {
  AttachmentContentTypeNotAllowedError,
  AttachmentEncryptedError,
  AttachmentFilenameInvalidError,
  AttachmentNotFoundError,
  AttachmentRecordClosedError,
  AttachmentRecordInvalidError,
  AttachmentTooLargeError,
} from './attachment.errors.js';
import type { AttachmentCaller, AttachmentRecord, RecordReference } from './attachment.model.js';
import { AttachmentAccessPolicy, AttachmentRuntime } from './attachment.ports.js';
import { type Admission, AttachmentRepository, type RecordPage } from './attachment.repository.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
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

/** A requested file whose values were checked and whose caller may add it. */
interface CheckedFile {
  readonly record: RecordReference;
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

type ServiceLogger = Pick<PinoLogger, 'debug' | 'info' | 'warn'>;

/** What the service itself decides, in the guard's log shape (RULINGS section 19). */
interface Decision {
  readonly caller: AttachmentCaller;
  readonly permission: 'attachment:view' | 'attachment:add';
  readonly record: RecordReference;
  /** The attachment asked for, or the parent record when none is named. */
  readonly resourceId: string;
}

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
/** What a confirmation answers: a file refused by its scan is an error with its own message. */
function accepted(scanned: AttachmentRecord): AttachmentRecord {
  if (scanned.refusalReason === 'encrypted') {
    throw new AttachmentEncryptedError();
  }
  return scanned;
}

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
    @Inject(MODULE_SWITCHES)
    private readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>,
  ) {
    this.hashing = new HashingSlots(config.attachments.maxConcurrentCompletions);
  }

  private readonly hashing: HashingSlots;
  /**
   * A recording is read whole to be cleaned, so a process takes one large one at a time, whatever
   * the installation allows for other files.
   */
  private readonly recordings = new HashingSlots(1);

  async requestUpload(caller: AttachmentCaller, request: UploadSlotRequest): Promise<UploadSlot> {
    const issue = await this.prepareUpload(caller, request);
    return issue();
  }

  /**
   * Checks the request and the caller's right to add the file, and returns what issues the slot.
   * The check reads the parent record on a connection of its own, so a caller with a transaction
   * prepares BEFORE opening it: a request that holds one connection and waits for a second stalls
   * the pool once every connection is held that way. Given the transaction of the caller's
   * idempotency claim, the row and the key commit or roll back together.
   */
  async prepareUpload(
    caller: AttachmentCaller,
    request: UploadSlotRequest,
  ): Promise<(tx?: TenantTransaction) => Promise<UploadSlot>> {
    const contentType = normaliseContentType(request.contentType);
    if (
      contentType === undefined ||
      !this.config.attachments.allowedContentTypes.includes(contentType)
    ) {
      throw new AttachmentContentTypeNotAllowedError(request.contentType.slice(0, 100));
    }
    const kind = mediaKindOf(contentType);
    const maxSizeBytes = Math.min(
      this.config.attachments.maxSizeBytes,
      kind === undefined ? Number.POSITIVE_INFINITY : MEDIA_LIMITS[kind].maxBytes,
    );
    if (request.sizeBytes > maxSizeBytes) {
      throw new AttachmentTooLargeError(maxSizeBytes);
    }
    const filename = normaliseFilename(request.filename);
    if (filename === undefined) {
      throw new AttachmentFilenameInvalidError();
    }
    const record = { recordType: request.recordType, recordId: request.recordId };
    await this.requireAttachable(caller, record, new AttachmentRecordInvalidError());
    await this.requireOpenRecord(caller, record);
    const file = { record, filename, contentType, sizeBytes: request.sizeBytes };
    return (tx) => this.issueSlot(caller, file, tx);
  }

  private async issueSlot(
    caller: AttachmentCaller,
    { record, filename, contentType, sizeBytes }: CheckedFile,
    tx: TenantTransaction | undefined,
  ): Promise<UploadSlot> {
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
        sizeBytes,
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
        sizeBytes,
        status: 'pending_upload',
        storageKey,
        createdAt: this.runtime.now(),
      },
      this.runtime.now(),
      tx,
      protectedFor === undefined ? undefined : this.admissionOf(caller, record),
    );
    this.logger.info(
      { attachmentId: id, recordType: record.recordType, sizeBytes },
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
    // A protected file is its uploading company's: the same person in a session for another
    // company is not its uploader, and row security would refuse the update.
    const otherCompany =
      attachment.protectedFor !== undefined && attachment.uploadedOrgId !== caller.principal.orgId;
    if (attachment.uploadedBy !== caller.userId || otherCompany) {
      throw new AttachmentNotFoundError();
    }
    // Hashing and scanning both read the whole file, so both run inside the slot.
    if (attachment.status !== 'pending_upload') {
      return accepted(
        await this.hashing.use(attachment.sizeBytes, () => this.scans.scan(attachment)),
      );
    }
    const { repository, runtime, logger } = this;
    // Asked again where the file joins the record: it may have been closed since the slot.
    await this.requireOpenRecord(caller, attachment);
    // The same for a submittal, which holds the answer under its own lock.
    const admit =
      attachment.protectedFor === undefined ? undefined : this.admissionOf(caller, attachment);
    const completion = new UploadCompletion(repository, this.storage, runtime, logger);
    const recordingBytes =
      mediaKindOf(attachment.declaredContentType) === undefined ? 0 : attachment.sizeBytes;
    const confirm = () =>
      underCompletionLease({ repository, runtime, logger }, attachment, (leased) =>
        completion.confirm(leased, sha256, admit),
      );
    return accepted(
      await this.hashing.use(attachment.sizeBytes, async () =>
        this.scans.scan(await this.recordings.use(recordingBytes, confirm)),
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
    await this.requireView({
      caller,
      permission: 'attachment:view',
      record,
      resourceId: record.recordId,
    });
    const protectedRecord = this.policy.isGrantProtected(record.recordType);
    // A record that serves its own files shows other companies none of its uploads.
    const ownOnly = !this.policy.allowsGeneralDownload(record.recordType);
    if (ownOnly && !protectedRecord) return { items: [], next: null };
    const rows = await this.repository.listByRecord(
      {
        tenantId: caller.tenantId,
        projectId: caller.projectId,
        ...(protectedRecord ? { protectedFor: caller.principal.orgId } : {}),
      },
      record,
      ownOnly ? { ...page, uploadedOrgId: caller.principal.orgId } : page,
    );
    const read = rows.slice(0, page.limit);
    const last = read.at(-1);
    // The list names only what may be opened, asked once for the whole page.
    const open = await this.policy.readableFiles(caller, read);
    const items: AttachmentRecord[] = read
      .filter((file) => open.has(file.id))
      .map(({ cursorAt: _, ...file }) => file);
    return {
      items,
      next:
        rows.length > page.limit && last !== undefined ? { at: last.cursorAt, id: last.id } : null,
    };
  }

  /** Metadata for one attachment; hidden and missing attachments are both 404 (D-04). */
  getAttachment(caller: AttachmentCaller, id: string): Promise<AttachmentRecord> {
    return this.requireVisible(caller, id);
  }

  /** A short-lived link to a clean file. Anything not clean (including infected) is reported as not found. */
  async requestDownload(caller: AttachmentCaller, id: string): Promise<DownloadLink> {
    const attachment = await this.requireVisible(caller, id);
    this.requireGeneralDownload(caller, attachment);
    if (!isDownloadable(attachment.status)) {
      throw new AttachmentNotFoundError();
    }
    const download = await callStorage(() =>
      this.storage.presignGet({
        key: attachment.storageKey,
        expiresInSeconds: readLinkSeconds(this.config.attachments.urlTtlSeconds),
        contentDisposition: attachmentContentDisposition(attachment.originalFilename),
        // Never echo the stored type: a browser must not render user content (T-19).
        responseContentType: 'application/octet-stream',
      }),
    );
    this.logger.info({ attachmentId: id }, 'Attachment download link issued');
    return { filename: attachment.originalFilename, download };
  }

  /** Some records serve their own files; the caller may see this one, so the answer is 403. */
  private requireGeneralDownload(caller: AttachmentCaller, attachment: AttachmentRecord): void {
    if (this.policy.allowsGeneralDownload(attachment.recordType)) return;
    const decision: Decision = {
      caller,
      permission: 'attachment:view',
      record: attachment,
      resourceId: attachment.id,
    };
    this.logDecision(decision, 'deny', ReasonCode.NoGrant, 'visible');
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      'Download this file from the record it belongs to.',
    );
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
    const decision: Decision = {
      caller,
      permission: 'attachment:add',
      record,
      resourceId: recordId,
    };
    if (await this.policy.canAttach(caller, record)) {
      this.requireModuleOn(decision);
      this.logDecision(decision, 'allow', ReasonCode.Allowed);
      return;
    }
    if (!(await this.policy.canView(caller, record))) {
      this.logDecision(decision, 'deny', ReasonCode.NoGrant, 'hidden');
      throw hidden;
    }
    this.requireModuleOn(decision);
    this.logDecision(decision, 'deny', ReasonCode.NoGrant, 'visible');
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      'You are not permitted to perform this action.',
    );
  }

  private async requireOpenRecord(
    caller: AttachmentCaller,
    record: RecordReference,
  ): Promise<void> {
    if (!(await this.policy.takesFiles(caller, record))) throw new AttachmentRecordClosedError();
  }

  /** A caller who may not know of the record learns nothing about its module either. */
  private async requireView(decision: Decision): Promise<void> {
    if (!(await this.policy.canView(decision.caller, decision.record))) {
      this.logDecision(decision, 'deny', ReasonCode.NoGrant, 'hidden');
      throw new AttachmentNotFoundError();
    }
    this.requireModuleOn(decision);
    this.logDecision(decision, 'allow', ReasonCode.Allowed);
  }

  private requireModuleOn(decision: Decision): void {
    if (!this.switches.isRecordTypeEnabled(decision.record.recordType)) {
      this.logDecision(decision, 'deny', 'MODULE_DISABLED', 'visible');
      throw new ModuleDisabledError();
    }
  }

  /** Identifiers and reason only: never a file name or a hash. */
  private logDecision(
    { caller, permission, resourceId }: Decision,
    effect: 'allow' | 'deny',
    reason: string,
    visibility: 'visible' | 'hidden' = 'visible',
  ): void {
    this.logger[effect === 'allow' ? 'debug' : 'info'](
      {
        principalId: caller.userId,
        permission,
        resourceType: 'attachment',
        resourceId,
        effect,
        visibility,
        reason,
      },
      'Authorization decision',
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
    if (attachment === undefined) {
      this.logHidden(caller, id);
      throw new AttachmentNotFoundError();
    }
    await this.requireView({
      caller,
      permission: 'attachment:view',
      record: attachment,
      resourceId: id,
    });
    const kept =
      this.isKeptFrom(caller, attachment) || !(await this.policy.mayReadFile(caller, attachment));
    if (kept) {
      this.logHidden(caller, id);
      throw new AttachmentNotFoundError();
    }
    assertOwnKey(attachment);
    return attachment;
  }

  /**
   * What another company than the uploader never sees: any upload of a record that serves its own
   * files, and a file of a shared record that was removed or rejected.
   */
  private isKeptFrom(caller: AttachmentCaller, attachment: AttachmentRecord): boolean {
    if (attachment.uploadedOrgId === caller.principal.orgId) return false;
    if (!this.policy.allowsGeneralDownload(attachment.recordType)) return true;
    return (
      attachment.protectedFor !== undefined &&
      (attachment.status === 'deleted' || attachment.status === 'rejected')
    );
  }

  private logHidden(caller: AttachmentCaller, id: string): void {
    this.logger.info(
      {
        principalId: caller.userId,
        permission: 'attachment:view',
        resourceType: 'attachment',
        resourceId: id,
        effect: 'deny',
        visibility: 'hidden',
        reason: ReasonCode.NoGrant,
      },
      'Authorization decision',
    );
  }
}
