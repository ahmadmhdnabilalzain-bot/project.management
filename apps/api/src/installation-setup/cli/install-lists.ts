/**
 * `node dist/installation-setup/cli/install-lists.js [--execute]` (in the repository:
 * `pnpm --filter @pm/api install:lists`). Fills an installation's trades, staff-document catalogue
 * and site checklists. A dry run unless told to execute. Steps:
 * docs/runbooks/first-administrator.md.
 *
 * Exit code 0: done, or the dry run is reported. 1: refused and nothing changed. 2: bad arguments,
 * bad configuration or a failure; run it again.
 */
import { parseArgs } from 'node:util';
import { PinoLogger } from 'nestjs-pino';
import { ConfigValidationError, loadConfig } from '../../config/index.js';
import { loadProvisioningConfig } from '../../config/provisioning-config.js';
import { logFailure } from '../../platform/audit/cli/log-failure.js';
import { createPool } from '../../platform/database/create-pool.js';
import { Database } from '../../platform/database/database.js';
import { registerSensitiveEnvironment } from '../../platform/redaction/registered-values.js';
import { fillInstallationLists, InstallationNotReady } from '../installation-lists.js';

const EXIT_REFUSED = 1;
const EXIT_ERROR = 2;
const ARGS_FROM = 2;
const USAGE = 'install-lists [--execute]';

class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

const logger = new PinoLogger({
  pinoHttp: { messageKey: 'message', base: { service: 'install-lists' } },
});

function isExecution(args: readonly string[]): boolean {
  try {
    const { values } = parseArgs({
      // `pnpm run x -- --flag` passes the separator through.
      args: args[0] === '--' ? args.slice(1) : [...args],
      options: { execute: { type: 'boolean', default: false } },
    });
    return values.execute;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'The arguments are unreadable.');
  }
}

async function main(): Promise<void> {
  // Before anything connects: a wrong flag changes nothing.
  const execute = isExecution(process.argv.slice(ARGS_FROM));
  registerSensitiveEnvironment(process.env);
  const { ownerDatabaseUrl, apiEnvironment } = loadProvisioningConfig(process.env);
  const config = loadConfig(apiEnvironment);
  const open = (url: string): Database =>
    new Database(
      createPool({ ...config.database, url, poolMax: 1 }, (error) => {
        logFailure(logger.logger, error, 'Idle database client error');
      }),
      config.database.statementTimeoutMs,
    );
  const owner = open(ownerDatabaseUrl);
  const app = open(config.database.url);
  try {
    await fillInstallationLists({ owner, app, execute, logger });
  } finally {
    await app.onApplicationShutdown();
    await owner.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  if (error instanceof InstallationNotReady) {
    logger.error({ code: error.code }, `${error.message} Nothing was changed.`);
    process.exitCode = EXIT_REFUSED;
    return;
  }
  if (error instanceof UsageError) logger.error({ usage: USAGE }, error.message);
  // Names the variables and what is wrong with each; never a value.
  else if (error instanceof ConfigValidationError) logger.error(error.message);
  else logFailure(logger.logger, error, 'The installation lists could not be filled');
  process.exitCode = EXIT_ERROR;
});
