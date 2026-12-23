import { readInstallationFromProcess } from '../../../config/client-folder-config.js';
import {
  loadSweeperConfigFromProcess,
  type SweeperConfig,
} from '../../../config/process-config.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { assertRestrictedRuntimeRole } from '../../../platform/database/runtime-role.js';
import { reportStartupFailure } from '../../../platform/logging/startup-failure.js';
import { createProcessLogger } from '../../../processes/process-runtime.js';
import { SystemAttachmentRuntime } from '../attachment.runtime.js';
import { DrizzleAbandonedUploadStore } from '../sweeper/abandoned-upload.store.js';
import { AttachmentSweeper } from '../sweeper/attachment-sweeper.js';
import { sweepProtectedObjects } from '../sweeper/protected-objects.js';

/**
 * One abandoned-upload sweep and one pass over the orphaned objects of shared records, then exit:
 * run it as a scheduled job (the chart's CronJob). It takes no database login but
 * `pm_attachment_sweeper`. Exit code 0 means every row and object was handled; 1 means a failure
 * (logged per row or object) or a startup problem.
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
    await assertRestrictedRuntimeRole(pool, 'sweeper');
    const sweeper = new AttachmentSweeper(
      new DrizzleAbandonedUploadStore(database),
      new SystemAttachmentRuntime(),
      config,
      logger,
    );
    const result = await sweeper.sweepOnce();
    const undeleted = await sweepProtectedObjects(config, database, logger);
    return result.failed === 0 && undeleted === 0 ? 0 : 1;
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
