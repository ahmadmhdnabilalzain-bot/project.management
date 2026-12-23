import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { APP_CONFIG } from '../../config/index.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { CanonicalCopyOnClean } from './attachment.canonical-copy.js';
import { underCompletionLease } from './attachment.completion-admission.js';
import { failureFields } from './attachment.log-fields.js';
import type { AttachmentRecord } from './attachment.model.js';
import { AttachmentRepository } from './attachment.repository.js';
import { AttachmentRuntime } from './attachment.ports.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import { needsScan } from './attachment-status.js';
import { ScanFailedError, VirusScanner } from './scan/virus-scanner.js';
import { callStorage } from './storage-call.js';

type ScanLogger = Pick<PinoLogger, 'info' | 'warn'>;

/**
 * Runs the malware scan of a confirmed upload and records the verdict (ADR-0007, T-19).
 *
 * Nothing but `clean` is ever served. An `infected` file is marked, then deleted from storage; if
 * the delete fails, the orphan sweep removes it. A scan the engine cannot decide leaves the file
 * `scan_failed` (unserved); it may be scanned again, up to `ATTACHMENT_SCAN_MAX_ATTEMPTS`, after
 * which it stays failed for a person to look at. An outage of the scanner or the storage costs no
 * attempt: the file waits as `quarantined`.
 *
 * Today the scan runs inline when the upload is confirmed, because the event consumer runtime that
 * would run it asynchronously is not on main yet. Calling `scan` again for a `scan_failed` file is
 * the retry path.
 */
@Injectable()
export class AttachmentScanService {
  constructor(
    @Inject(ObjectStorage) private readonly storage: Pick<ObjectStorage, 'delete'>,
    @Inject(VirusScanner) private readonly scanner: VirusScanner,
    @Inject(AttachmentTransitions) private readonly transitions: AttachmentTransitions,
    @Inject(AttachmentRuntime) private readonly runtime: AttachmentRuntime,
    @Inject(APP_CONFIG)
    private readonly config: {
      readonly attachments: { readonly scan: { readonly maxAttempts: number } };
    },
    @Inject(AttachmentRepository) private readonly repository: AttachmentRepository,
    @Inject(CanonicalCopyOnClean) private readonly copies: CanonicalCopyOnClean,
    @InjectPinoLogger(AttachmentScanService.name) private readonly logger: ScanLogger,
  ) {}

  /** Returns the attachment after the verdict. A file that needs no scan comes back unchanged. */
  async scan(attachment: AttachmentRecord): Promise<AttachmentRecord> {
    if (!needsScan(attachment.status) || (attachment.refusalReason ?? null) !== null) {
      return attachment;
    }
    let current = attachment;
    if (current.status === 'scan_failed') {
      if (current.scanAttempts >= this.config.attachments.scan.maxAttempts) {
        return current;
      }
      current = await this.transitions.moveTo(current, 'quarantined');
    }
    // One scan per file across replicas: a repeated confirm is refused, not scanned again.
    const { repository, runtime, logger } = this;
    return underCompletionLease(
      { repository, runtime, logger },
      current,
      ({ attachment: leased }) => this.judge(leased),
    );
  }

  private async judge(current: AttachmentRecord): Promise<AttachmentRecord> {
    let verdict;
    try {
      verdict = await this.scanner.scan({ key: current.storageKey, sizeBytes: current.sizeBytes });
    } catch (error) {
      if (!(error instanceof ScanFailedError)) {
        throw error;
      }
      this.logger.warn(
        {
          attachmentId: current.id,
          engine: this.scanner.engine,
          reason: error.reason,
          attempts: current.scanAttempts + (error.isOutage ? 0 : 1),
        },
        'Attachment scan reached no verdict',
      );
      return error.isOutage
        ? current
        : this.transitions.moveTo(current, 'scan_failed', { countScanAttempt: true });
    }

    if (verdict.outcome === 'clean') {
      const after = this.copies.for(current);
      const clean = await this.transitions.moveTo(current, 'clean', {
        scannedAt: this.runtime.now(),
        ...(after === undefined ? {} : { after }),
      });
      this.logger.info(
        { attachmentId: clean.id, engine: this.scanner.engine },
        'Attachment is clean',
      );
      return clean;
    }
    if (verdict.outcome === 'encrypted') {
      const refused = await this.transitions.moveTo(current, 'scan_failed', {
        scannedAt: this.runtime.now(),
        refusalReason: 'encrypted',
      });
      await this.removeEncrypted(refused);
      return refused;
    }
    // Record first: a delete that succeeds before a failed mark would lose the verdict.
    const infected = await this.transitions.moveTo(current, 'infected', {
      scannedAt: this.runtime.now(),
    });
    await this.removeInfected(infected, verdict.signature);
    return infected;
  }

  private async removeInfected(infected: AttachmentRecord, signature: string): Promise<void> {
    const fields = { attachmentId: infected.id, engine: this.scanner.engine, signature };
    try {
      await callStorage(() => this.storage.delete(infected.storageKey));
    } catch (error) {
      this.logger.warn(
        { ...fields, ...failureFields(error) },
        'Could not remove an infected object; an orphan sweep removes it once deletion is on',
      );
      return;
    }
    this.logger.warn(fields, 'Attachment is infected and was removed');
  }

  private async removeEncrypted(refused: AttachmentRecord): Promise<void> {
    const fields = { attachmentId: refused.id, engine: this.scanner.engine };
    try {
      await callStorage(() => this.storage.delete(refused.storageKey));
    } catch (error) {
      this.logger.warn(
        { ...fields, ...failureFields(error) },
        'Could not remove a password-protected object',
      );
      return;
    }
    this.logger.warn(fields, 'Attachment is password-protected and was refused');
  }
}
