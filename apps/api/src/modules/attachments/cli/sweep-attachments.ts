import { readInstallationFromProcess } from '../../../config/client-folder-config.js';
import {
  loadSweeperConfigFromProcess,
  type SweeperConfig,
} from '../../../config/process-config.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { reportStartupFailure } from '../../../platform/logging/startup-failure.js';
import { createProcessLogger } from '../../../processes/process-runtime.js';
import { SystemAttachmentRuntime } from '../attachment.runtime.js';
import { DrizzleAbandonedUploadStore } from '../sweeper/abandoned-upload.store.js';
import { AttachmentSweeper } from '../sweeper/attachment-sweeper.js';

/**
 * One abandoned-upload sweep, then exit: run it as a scheduled job (the chart's CronJob). It holds
 * only the `pm_attachment_sweeper` login. Exit code 0 means every row was handled; 1 means a failure
 * (logged per row) or a startup problem.
 */
async function run(): Promise<number> {
  let config: SweeperConfig;
  try {
    config = loadSweeperConfigFromProcess();
  } catch (error) {
    reportStartupFailure('attachment-sweeper', error);
    return 1;
  }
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
    createProcessLogger(
      { logLevel: 'info', ...readInstallationFromProcess() },
      'attachment-sweeper',
    ).fatal({ err: error, code: 'ATTACHMENT_SWEEP_FAILED' }, 'attachment sweep failed');
    process.exitCode = 1;
  },
);
