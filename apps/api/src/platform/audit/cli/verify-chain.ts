import { pino } from 'pino';
import { loadConfigFromProcess } from '../../../config/index.js';
import { createPool } from '../../database/create-pool.js';
import { Database } from '../../database/database.js';
import { verifyChain } from '../chain-verifier.js';
import { logFailure } from './log-failure.js';

/**
 * `pnpm --filter @pm/api audit:verify <tenant-uuid> [fromSeq]`
 *
 * Verifies one tenant's audit chain as the runtime role (DATABASE_URL), so row-level
 * security applies. Prints one JSON line. Exit code 0: chain intact. 1: broken.
 * 2: bad usage or the database could not be read. Compare `headSeq` and `headHash`
 * with the latest anchor to detect a truncated tail (D-09).
 */
const EXIT_OK = 0;
const EXIT_BROKEN = 1;
const EXIT_ERROR = 2;
const ARG_TENANT = 2;
const ARG_FROM_SEQ = 3;

async function main(): Promise<number> {
  const logger = pino({ messageKey: 'message', base: { service: 'audit-verify' } });
  const tenantId = process.argv[ARG_TENANT];
  const fromSeqText = process.argv[ARG_FROM_SEQ];
  if (tenantId === undefined) {
    logger.error('Usage: audit:verify <tenant-uuid> [fromSeq]');
    return EXIT_ERROR;
  }
  const fromSeq = fromSeqText === undefined ? undefined : Number(fromSeqText);
  if (fromSeq !== undefined && !Number.isSafeInteger(fromSeq)) {
    logger.error('fromSeq must be an integer');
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
    const result = await database.withTenant(tenantId, (transaction) =>
      verifyChain(transaction, tenantId, { ...(fromSeq === undefined ? {} : { fromSeq }), logger }),
    );
    return result.ok ? EXIT_OK : EXIT_BROKEN;
  } finally {
    await database.onApplicationShutdown();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logFailure(pino({ messageKey: 'message' }), error, 'Audit verification could not run');
    process.exitCode = EXIT_ERROR;
  });
