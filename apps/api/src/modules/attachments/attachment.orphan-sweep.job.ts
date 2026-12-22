/** The orphan sweep as a recurring job (RULINGS §15); the work is `attachment.orphan-sweep.ts`. */
import { defineJob, type JobResources, type JobRun } from '../../platform/jobs/define-job.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import { sweepOrphanedUploads } from './attachment.orphan-sweep.js';
import { DrizzleAttachmentRepository } from './attachment.repository.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';
import type { AttachmentLogger } from './attachment.storage.js';

/** Small enough to end within the drain limit when the process is asked to stop. */
export const SWEEP_BATCH = 200;
const COUNTS = ['examined', 'deleted', 'wouldDelete', 'failed', 'kept', 'unrecognised'] as const;

export const attachmentOrphanSweepJob = defineJob({
  name: 'attachments.orphan-sweep',
  module: 'attachments',
  everyMs: 3_600_000,
  timeLimitMs: 600_000,
  create: (resources) => {
    if (resources.orphanSweep === 'off') {
      return { unavailable: 'ATTACHMENT_ORPHAN_SWEEP is off' };
    }
    return resources.storage === null
      ? { unavailable: 'no object storage is configured' }
      : { run: sweepRun(resources, resources.storage) };
  },
});

/** Sweeps batch after batch until the last key, or until asked to stop. */
function sweepRun(resources: JobResources, storage: ObjectStorage): JobRun {
  const repository = new DrizzleAttachmentRepository(resources.database);
  const runtime = new SystemAttachmentRuntime();
  const dryRun = resources.orphanSweep !== 'delete';
  // The run has its own log line, so a batch's line is left out.
  const logger: AttachmentLogger = {
    info: () => undefined,
    warn: (fields: unknown, message?: string) => {
      resources.logger.warn({ ...(fields as Record<string, unknown>) }, message ?? '');
    },
  };
  return async ({ signal, state }) => {
    const totals = Object.fromEntries(COUNTS.map((count) => [count, 0]));
    let cursor = await state.read();
    do {
      const report = await sweepOrphanedUploads(
        { repository, storage, runtime, logger },
        { dryRun, cursor, limit: SWEEP_BATCH },
      );
      for (const count of COUNTS) {
        totals[count] = (totals[count] ?? 0) + report[count];
      }
      cursor = report.nextCursor;
      await state.write(cursor);
    } while (cursor !== undefined && !signal.aborted);
    return { ...totals, complete: cursor === undefined ? 1 : 0, dryRun: dryRun ? 1 : 0 };
  };
}
