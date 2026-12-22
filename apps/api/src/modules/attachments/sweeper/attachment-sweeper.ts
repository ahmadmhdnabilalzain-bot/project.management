import type { PinoLogger } from 'nestjs-pino';
import type { SweeperConfig } from '../../../config/process-config.js';
import type { AttachmentRuntime } from '../attachment.ports.js';
import { type AbandonedUploadStore } from './abandoned-upload.store.js';

export interface SweepResult {
  /** Abandoned uploads found in this pass (at most the batch size). */
  readonly examined: number;
  /** Row marked `deleted`. */
  readonly deleted: number;
  /** Row changed under the sweeper (the client confirmed in time): left alone. */
  readonly skipped: number;
  /** Database failure for this row; logged, the row stays pending, the next pass retries. */
  readonly failed: number;
}

type SweeperLogger = Pick<PinoLogger, 'info' | 'warn' | 'error'>;

/**
 * Closes abandoned uploads: a presigned upload slot never confirmed within
 * `ATTACHMENT_PENDING_MAX_AGE_SECONDS` leaves a `pending_upload` row, which this marks `deleted`,
 * whether or not an object was ever written. It owns rows only and never touches storage: objects
 * belong to the orphan sweep (`attachment.orphan-sweep.ts`), which removes those of closed rows.
 *
 * One bad row never stops the batch. Failures are logged with the attachment id and counted in the
 * result so the caller can alert; nothing is swallowed.
 */
export class AttachmentSweeper {
  constructor(
    private readonly store: AbandonedUploadStore,
    private readonly runtime: AttachmentRuntime,
    private readonly config: Pick<SweeperConfig, 'pendingMaxAgeSeconds' | 'batchSize'>,
    private readonly logger: SweeperLogger,
  ) {}

  async sweepOnce(): Promise<SweepResult> {
    const now = this.runtime.now();
    const cutoff = new Date(now.getTime() - this.config.pendingMaxAgeSeconds * 1000);
    const abandoned = await this.store.findAbandoned(cutoff, now, this.config.batchSize);
    let deleted = 0;
    let skipped = 0;
    let failed = 0;
    for (const upload of abandoned) {
      try {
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
