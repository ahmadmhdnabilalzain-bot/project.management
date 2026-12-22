import { pino } from 'pino';
import { z } from 'zod';
import { loadConfigFromProcess } from '../../../config/index.js';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { KEY_AUDIT_ACTIONS, recordKeyEvent } from '../../../platform/crypto/key-events.js';
import { logFailure } from '../../../platform/audit/cli/log-failure.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { SessionKeyRepository } from '../repositories/session-key.repository.js';

/**
 * `node dist/modules/auth-session/cli/rotate-session-key.js <tenant-uuid>` (in the repository:
 * `pnpm --filter @pm/api keys:rotate-session <tenant-uuid>`), after rotating the session key in the key store.
 * Retires the active data key; restart the API so that every replica makes and uses a new one.
 * Signed-in users stay signed in. The tenant is the installation's one, whose audit chain records it.
 * Exit code 0: done. 2: the database could not be written.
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
    const tenantId = z.uuid().parse(process.argv[2]);
    // One transaction: the key is retired and the audit event is written, or neither.
    const retired = await database.withTenant(tenantId, async (tx) => {
      const count = await new SessionKeyRepository(tx).retireActive();
      const audit = new AuditWriter();
      await recordKeyEvent(audit, tx, tenantId, KEY_AUDIT_ACTIONS.sessionKeyRotated);
      return count;
    });
    logger.info({ retired }, 'Session data key retired: restart the API to use a new one');
  } finally {
    await database.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  logFailure(pino({ messageKey: 'message' }), error, 'Session key rotation failed');
  process.exitCode = 2;
});
