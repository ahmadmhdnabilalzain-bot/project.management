import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../config/index.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { createLoggerOptions } from '../../../platform/logging/logger-options.js';
import { S3ObjectStorage } from '../../../platform/storage/index.js';
import { SystemAttachmentRuntime } from '../attachment.runtime.js';
import { DrizzleAbandonedUploadStore } from './abandoned-upload.store.js';
import { AttachmentSweeper } from './attachment-sweeper.js';

/**
 * One abandoned-upload sweep, then exit: run it as a scheduled job (a Kubernetes CronJob, a Render
 * cron job). It connects as the dedicated `pm_attachment_sweeper` role through its own pool, never
 * as the API's role. Exit code 0 means every row was handled; 1 means a failure (logged per row) or
 * a startup problem.
 */
async function run(): Promise<number> {
  const config = loadConfigFromProcess();
  const logger = pino(createLoggerOptions(config));
  const { databaseUrl } = config.attachments.sweeper;
  if (databaseUrl === undefined || config.objectStorage === null) {
    logger.error(
      'The sweeper needs ATTACHMENT_SWEEPER_DATABASE_URL (the pm_attachment_sweeper role) and the S3_* settings.',
    );
    return 1;
  }
  const pool = createPool(
    {
      url: databaseUrl,
      poolMax: 2,
      connectTimeoutMs: config.database.connectTimeoutMs,
      statementTimeoutMs: config.database.statementTimeoutMs,
    },
    (error) => {
      logger.error({ err: error }, 'Idle database client error');
    },
  );
  const database = new Database(pool, config.database.statementTimeoutMs);
  try {
    const sweeper = new AttachmentSweeper(
      new DrizzleAbandonedUploadStore(database),
      new S3ObjectStorage(config.objectStorage),
      new SystemAttachmentRuntime(),
      config.attachments,
      logger,
    );
    const result = await sweeper.sweepOnce();
    return result.failed === 0 ? 0 : 1;
  } finally {
    await database.onApplicationShutdown();
  }
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`Attachment sweeper failed: ${String(error)}\n`);
    process.exitCode = 1;
  },
);
