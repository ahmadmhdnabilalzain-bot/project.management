/**
 * `node dist/installation-setup/cli/seed-demo.js` (in the repository:
 * `pnpm --filter @pm/api seed:demo`). Writes the demo records into an installation that was made
 * with `install-first-admin --demo`. Steps: docs/runbooks/demo-installation.md.
 *
 * Exit code 0: done. 1: refused and nothing changed. 2: a failure; run it again.
 */
import 'reflect-metadata';
import { PinoLogger } from 'nestjs-pino';
import { ConfigValidationError, loadConfig } from '../../config/index.js';
import { loadProvisioningConfig } from '../../config/provisioning-config.js';
import { logFailure } from '../../platform/audit/cli/log-failure.js';
import { createPool } from '../../platform/database/create-pool.js';
import { Database } from '../../platform/database/database.js';
import { registerSensitiveEnvironment } from '../../platform/redaction/registered-values.js';
import { openDemoApplication } from '../demo/demo-application.js';
import { NotADemoInstallation, seedDemoInstallation } from '../demo/seed-demo.js';

const EXIT_REFUSED = 1;
const EXIT_ERROR = 2;
const DEMO_PROFILES: readonly string[] = ['local', 'demo'];

const logger = new PinoLogger({
  pinoHttp: { messageKey: 'message', base: { service: 'seed-demo' } },
});

async function main(): Promise<void> {
  registerSensitiveEnvironment(process.env);
  // A second lock beside the mark: a production deployment never takes demo records.
  if (!DEMO_PROFILES.includes(process.env['DEPLOYMENT_PROFILE'] ?? '')) {
    throw new NotADemoInstallation();
  }
  const { ownerDatabaseUrl, apiEnvironment } = loadProvisioningConfig(process.env);
  const config = loadConfig(apiEnvironment);
  const owner = new Database(
    createPool({ ...config.database, url: ownerDatabaseUrl, poolMax: 1 }, (error) => {
      logFailure(logger.logger, error, 'Idle database client error');
    }),
    config.database.statementTimeoutMs,
  );
  const app = await openDemoApplication(config);
  try {
    await seedDemoInstallation({ app, owner, logger });
  } finally {
    await app.close();
    await owner.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  if (error instanceof NotADemoInstallation) {
    logger.error({ code: error.code }, `${error.message} Nothing was changed.`);
    process.exitCode = EXIT_REFUSED;
    return;
  }
  if (error instanceof ConfigValidationError) logger.error(error.message);
  else logFailure(logger.logger, error, 'The demo records could not be written');
  process.exitCode = EXIT_ERROR;
});
