import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../config/index.js';
import { logFailure } from '../../audit/cli/log-failure.js';
import { createPool } from '../../database/create-pool.js';
import { Database } from '../../database/database.js';
import { createKeyStore } from '../key-store/key-store.js';
import { createKeyPort } from '../key-port.factory.js';
import { DrizzlePersonDataKeyStore } from '../person-data-key-store.js';
import { PersonDataKeys } from '../person-data-keys.js';
import { rewrapPersonKeys } from '../rewrap-person-keys.js';

/**
 * `node dist/platform/crypto/cli/rewrap-keys.js <tenant-uuid>` (in the repository:
 * `pnpm --filter @pm/api keys:rewrap <tenant-uuid>`), after rotating the master key in the key
 * store. Runs as the runtime role. Exit code 0: every key is on the latest version. 2: it is not.
 */
const EXIT_OK = 0;
const EXIT_ERROR = 2;
const ARG_TENANT = 2;

async function main(): Promise<number> {
  const logger = pino({ messageKey: 'message', base: { service: 'keys-rewrap' } });
  const tenantId = process.argv[ARG_TENANT];
  if (tenantId === undefined) {
    logger.error('Usage: keys:rewrap <tenant-uuid>');
    return EXIT_ERROR;
  }
  const config = loadConfigFromProcess();
  const client = createKeyStore(config.keyStore).personData;
  if (config.crypto.provider !== 'transit' || client === null) {
    logger.error('keys:rewrap needs CRYPTO_KEY_PROVIDER=transit');
    return EXIT_ERROR;
  }
  const database = new Database(
    createPool(config.database, (error) => {
      logFailure(logger, error, 'Idle database client error');
    }),
    config.database.statementTimeoutMs,
  );
  try {
    const latestVersion = await client.checkMasterKey();
    const keys = new PersonDataKeys(
      createKeyPort(config, { sessions: null, personData: client }),
      new DrizzlePersonDataKeyStore(),
      logger,
    );
    const moved = await rewrapPersonKeys(
      (run) => database.withTenant(tenantId, run),
      keys,
      latestVersion,
    );
    logger.info({ moved, latestVersion }, 'Person data keys are on the latest version');
    return EXIT_OK;
  } finally {
    await database.onApplicationShutdown();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logFailure(pino({ messageKey: 'message' }), error, 'Key re-wrap could not finish');
    process.exitCode = EXIT_ERROR;
  });
