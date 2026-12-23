import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../../config/index.js';
import { logFailure } from '../../../../platform/audit/cli/log-failure.js';
import { createPool } from '../../../../platform/database/create-pool.js';
import { Database } from '../../../../platform/database/database.js';
import { findStuckInstances } from '../stuck-instances.js';

/**
 * `pnpm --filter @pm/api workflow:stuck <tenant-uuid>`
 *
 * Lists the approvals of one tenant that have no open step, one JSON line each with ids only, as
 * the runtime role (DATABASE_URL). It changes nothing. Exit code 0: none. 1: found some.
 * 2: bad usage or the database could not be read.
 */
const EXIT_NONE = 0;
const EXIT_FOUND = 1;
const EXIT_ERROR = 2;
const ARG_TENANT = 2;

async function main(): Promise<number> {
  const logger = pino({ messageKey: 'message', base: { service: 'workflow-stuck' } });
  const tenantId = process.argv[ARG_TENANT];
  if (tenantId === undefined) {
    logger.error('Usage: workflow:stuck <tenant-uuid>');
    return EXIT_ERROR;
  }
  const config = loadConfigFromProcess();
  const database = new Database(
    createPool(config.database, (error) => {
      logFailure(logger, error, 'Idle database client error');
    }),
    config.database.statementTimeoutMs,
  );
  try {
    const stuck = await database.withTenant(tenantId, findStuckInstances);
    for (const instance of stuck) {
      logger.warn(instance, 'An approval has no open step');
    }
    logger.info({ count: stuck.length }, 'Stuck approval check finished');
    return stuck.length === 0 ? EXIT_NONE : EXIT_FOUND;
  } finally {
    await database.onApplicationShutdown();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logFailure(pino({ messageKey: 'message' }), error, 'Stuck approval check could not run');
    process.exitCode = EXIT_ERROR;
  });
