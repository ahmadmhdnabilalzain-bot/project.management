import type { PinoLogger } from 'nestjs-pino';
import type { AttachmentConfig } from '../../../config/index.js';
import { type ObjectStorage } from '../../../platform/storage/index.js';
import type { AttachmentRuntime } from '../attachment.ports.js';
import { type AbandonedUploadStore } from './abandoned-upload.store.js';

export interface SweepResult {
  /** Abandoned uploads found in this pass (at most the batch size). */
  readonly examined: number;
  /** Object removed and row marked `deleted`. */
  readonly deleted: number;
  /** Row changed under the sweeper (the client confirmed in time): left alone. */
  readonly skipped: number;
  /** Storage or database failure for this row; logged, the row stays pending, the next pass retries. */
  readonly failed: number;
}

type SweeperLogger = Pick<PinoLogger, 'info' | 'warn' | 'error'>;

/**
 * Removes abandoned uploads: a presigned upload slot that was never confirmed within
 * `ATTACHMENT_PENDING_MAX_AGE_SECONDS` leaves a `pending_upload` row and possibly an object in the
 * client-writable `pending` prefix. For each, delete the object (idempotent) and then mark the row
 * `deleted`. Order matters: a failure between the two leaves the row pending, so the next pass
 * retries; the reverse order could strand an object nothing points at.
 *
 * One bad row never stops the batch. Failures are logged with the attachment id and counted in the
 * result so the caller can alert; nothing is swallowed.
 */
export class AttachmentSweeper {
  constructor(
    private readonly store: AbandonedUploadStore,
    private readonly storage: ObjectStorage,
    private readonly runtime: AttachmentRuntime,
    private readonly config: AttachmentConfig,
    private readonly logger: SweeperLogger,
  ) {}

  async sweepOnce(): Promise<SweepResult> {
    const now = this.runtime.now();
    const cutoff = new Date(now.getTime() - this.config.pendingMaxAgeSeconds * 1000);
    const abandoned = await this.store.findAbandoned(cutoff, now, this.config.sweeper.batchSize);
    let deleted = 0;
    let skipped = 0;
    let failed = 0;
    for (const upload of abandoned) {
      try {
        await this.storage.delete(upload.storageKey);
        if (await this.store.markDeleted(upload, now)) {
          deleted += 1;
        } else {
          skipped += 1;
        }
      } catch (error) {
        failed += 1;
        this.logger.error(
          { err: error, attachmentId: upload.id, tenantId: upload.tenantId },
          'Sweeping an abandoned upload failed; it stays pending and is retried on the next pass',
        );
      }
    }
    const result = { examined: abandoned.length, deleted, skipped, failed };
    this.logger.info(result, 'Abandoned upload sweep finished');
    return result;
  }
}
