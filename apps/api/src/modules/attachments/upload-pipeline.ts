import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/index.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { HashingSlots, underCompletionLease } from './attachment.completion-admission.js';
import { AttachmentEncryptedError } from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';
import { AttachmentRuntime } from './attachment.ports.js';
import { type Admission, AttachmentRepository } from './attachment.repository.js';
import { UploadCompletion } from './attachment.upload-completion.js';

/**
 * From confirmed bytes to a verdict, for a file whose caller is already authorised: one pipeline
 * for project and private files, so that both share its cap on large files.
 */
@Injectable()
export class UploadPipeline {
  private readonly hashing: HashingSlots;

  constructor(
    @Inject(AttachmentRepository) private readonly repository: AttachmentRepository,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(AttachmentRuntime) private readonly runtime: AttachmentRuntime,
    @Inject(AttachmentScanService) private readonly scans: AttachmentScanService,
    @InjectPinoLogger(UploadPipeline.name)
    private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.hashing = new HashingSlots(config.attachments.maxConcurrentCompletions);
  }

  /**
   * Idempotent: a file past `pending_upload` is only scanned again if it still has no verdict.
   * A password-protected file is refused with its own error.
   */
  async completeAndScan(
    attachment: AttachmentRecord,
    sha256: string,
    admit?: Admission,
  ): Promise<AttachmentRecord> {
    const { repository, runtime, logger } = this;
    // Hashing and scanning both read the whole file, so both run inside the slot.
    const scanned = await this.hashing.use(attachment.sizeBytes, async () => {
      if (attachment.status !== 'pending_upload') return this.scans.scan(attachment);
      const completion = new UploadCompletion(repository, this.storage, runtime, logger);
      return this.scans.scan(
        await underCompletionLease({ repository, runtime, logger }, attachment, (leased) =>
          completion.confirm(leased, sha256, admit),
        ),
      );
    });
    if (scanned.refusalReason === 'encrypted') {
      throw new AttachmentEncryptedError();
    }
    return scanned;
  }
}
