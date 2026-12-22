import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../config/index.js';
import { logFailure } from '../../../platform/audit/cli/log-failure.js';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { createKeyPort } from '../../../platform/crypto/key-port.factory.js';
import { createKeyStore } from '../../../platform/crypto/key-store/key-store.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { SignatureKeys } from '../signature-keys.js';
import { parseArguments, USAGE } from './arguments.js';

/**
 * `node dist/modules/signatures/cli/rotate-seal-key.js` (in the repository:
 * `pnpm --filter @pm/api keys:rotate-seal`). Runs as the runtime role. Without a flag it rotates a
 * key older than twelve months, so it is safe to run on a schedule. Exit code 0: done, 2: not.
 */
const EXIT_ERROR = 2;
const ARGS_FROM = 2;

async function main(): Promise<number> {
  const logger = pino({ messageKey: 'message', base: { service: 'keys-rotate-seal' } });
  const command = parseArguments(process.argv.slice(ARGS_FROM));
  if (command === undefined) {
    logger.error(USAGE);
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
    const keys = new SignatureKeys({
      database,
      keyPort: createKeyPort(config, createKeyStore(config.keyStore)),
      audit: new AuditWriter(),
      now: () => new Date(),
      logger,
    });
    const active =
      command.kind === 'compromised'
        ? await keys.markCompromised(command.tenantId, command.kid, command.at, null)
        : command.kind === 'now'
          ? await keys.rotate(command.tenantId, null)
          : await keys.rotateIfDue(command.tenantId);
    logger.info({ kid: active?.kid ?? null }, active ? 'Seal key in use' : 'No rotation was due');
    return 0;
  } finally {
    await database.onApplicationShutdown();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logFailure(pino({ messageKey: 'message' }), error, 'Seal key rotation could not finish');
    process.exitCode = EXIT_ERROR;
  });
