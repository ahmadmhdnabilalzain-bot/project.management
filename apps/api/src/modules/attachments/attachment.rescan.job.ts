/** The rescan of waiting files as a recurring job (RULINGS §15); the work is `attachment.rescan.ts`. */
import { Outbox } from '../../platform/events/outbox.js';
import { defineJob, type JobRun, type ScanResources } from '../../platform/jobs/define-job.js';
import type { Database } from '../../platform/database/database.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { CanonicalCopyOnClean } from './attachment.canonical-copy.js';
import { DrizzleAttachmentRepository } from './attachment.repository.js';
import { rescanWaitingFiles } from './attachment.rescan.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import { WaitingFiles } from './attachment.waiting.js';
import {
  CANONICAL_COPY_RECORD_TYPES,
  DRAWING_CONVERSION_RECORD_TYPES,
  MODEL_CONVERSION_RECORD_TYPES,
} from './canonical-copy-record-types.js';

export const attachmentRescanJob = defineJob({
  name: 'attachments.rescan',
  module: 'attachments',
  everyMs: 120_000,
  timeLimitMs: 900_000,
  create: ({ scan, database, logger }) => {
    if (scan === undefined) {
      return { unavailable: 'no virus scanner or no identity to read files is configured' };
    }
    return { run: rescanRun(database, scan, logger) };
  },
});

export function rescanRun(
  database: Database,
  { scanner, storage, maxAttempts, drawingConversion, modelConversion }: ScanResources,
  logger: EventLogger,
): JobRun {
  const repository = new DrizzleAttachmentRepository(database);
  const runtime = new SystemAttachmentRuntime();
  const scans = new AttachmentScanService(
    storage,
    scanner,
    new AttachmentTransitions(repository, runtime),
    runtime,
    { attachments: { scan: { maxAttempts } } },
    repository,
    new CanonicalCopyOnClean(
      {
        get: (type) => ({
          canonicalCopy: CANONICAL_COPY_RECORD_TYPES.includes(type),
          drawingConversion: DRAWING_CONVERSION_RECORD_TYPES.includes(type),
          modelConversion: MODEL_CONVERSION_RECORD_TYPES.includes(type),
        }),
      },
      new Outbox(),
      drawingConversion,
      modelConversion,
    ),
    {
      info: (fields: unknown, message?: string) => {
        logger.info({ ...(fields as Record<string, unknown>) }, message ?? '');
      },
      warn: (fields: unknown, message?: string) => {
        logger.warn({ ...(fields as Record<string, unknown>) }, message ?? '');
      },
    },
  );
  return (context) =>
    rescanWaitingFiles(
      {
        waiting: new WaitingFiles(database),
        repository,
        scans,
        scanner,
        runtime,
        maxAttempts,
        logger,
      },
      context,
    );
}
