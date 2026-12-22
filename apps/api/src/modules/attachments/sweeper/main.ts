import { loadSweeperConfigFromProcess } from '../../../config/process-config.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { createProcessLogger } from '../../../processes/process-runtime.js';
import { SystemAttachmentRuntime } from '../attachment.runtime.js';
import { DrizzleAbandonedUploadStore } from './abandoned-upload.store.js';
import { AttachmentSweeper } from './attachment-sweeper.js';

/**
 * One abandoned-upload sweep, then exit: run it as a scheduled job (the chart's CronJob). It holds
 * only the `pm_attachment_sweeper` login. Exit code 0 means every row was handled; 1 means a failure
 * (logged per row) or a startup problem.
 */
async function run(): Promise<number> {
  const config = loadSweeperConfigFromProcess();
  const logger = createProcessLogger(config, 'attachment-sweeper');
  const pool = createPool({ ...config.database, poolMax: 2 }, (error) => {
    logger.error({ err: error }, 'Idle database client error');
  });
  const database = new Database(pool, config.database.statementTimeoutMs);
  try {
    const sweeper = new AttachmentSweeper(
      new DrizzleAbandonedUploadStore(database),
      new SystemAttachmentRuntime(),
      config,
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
