import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../config/index.js';
import { logFailure } from '../../../platform/audit/cli/log-failure.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { SessionKeyRepository } from '../repositories/session-key.repository.js';

/**
 * `node dist/modules/auth-session/cli/rotate-session-key.js` (in the repository:
 * `pnpm --filter @pm/api keys:rotate-session`), after rotating the session key in the key store.
 * Retires the active data key; restart the API so that every replica makes and uses a new one.
 * Signed-in users stay signed in. Exit code 0: done. 2: the database could not be written.
 */
async function main(): Promise<void> {
  const logger = pino({ messageKey: 'message', base: { service: 'keys-rotate-session' } });
  const config = loadConfigFromProcess();
  const database = new Database(
    createPool(config.database, (error) => {
      logFailure(logger, error, 'Idle database client error');
    }),
    config.database.statementTimeoutMs,
  );
  try {
    const retired = await new SessionKeyRepository(database.client).retireActive();
    logger.info({ retired }, 'Session data key retired: restart the API to use a new one');
  } finally {
    await database.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  logFailure(pino({ messageKey: 'message' }), error, 'Session key rotation failed');
  process.exitCode = 2;
});
