import { pino } from 'pino';
import { loadAuditVerifyConfigFromProcess } from '../../../config/process-config.js';
import { createPool } from '../../database/create-pool.js';
import { Database } from '../../database/database.js';
import { assertRestrictedRuntimeRole } from '../../database/runtime-role.js';
import { chainCheckFields, chainFailed, checkChain } from '../chain-check.js';
import { verifyChain } from '../chain-verifier.js';
import { S3AuditAnchorStore } from '../s3-audit-anchor-store.js';
import { logFailure } from './log-failure.js';

/**
 * `audit:verify <tenant-uuid> [fromSeq]` or `audit:verify <tenant-uuid> --anchors`
 *
 * Verifies one tenant's audit chain as the read-only audit role (AUDIT_VERIFY_DATABASE_URL), with
 * the code of the daily job; `--anchors` also compares it with every anchor, which is what
 * shows a removed tail (D-09). It writes nothing. Exit code 0: intact. 1: broken, or not what was
 * anchored. 2: bad usage, the database or the anchor store could not be read, or `--anchors` found none.
 */
const EXIT_OK = 0;
const EXIT_BROKEN = 1;
const EXIT_ERROR = 2;
const FIRST_ARGUMENT = 2;
const ANCHORS_FLAG = '--anchors';

async function main(): Promise<number> {
  const logger = pino({ messageKey: 'message', base: { service: 'audit-verify' } });
  const args = process.argv.slice(FIRST_ARGUMENT);
  const compare = args.includes(ANCHORS_FLAG);
  const [tenantId, fromSeqText] = args.filter((argument) => argument !== ANCHORS_FLAG);
  if (tenantId === undefined || (compare && fromSeqText !== undefined)) {
    logger.error('Usage: audit:verify <tenant-uuid> [fromSeq | --anchors]');
    return EXIT_ERROR;
  }
  const fromSeq = fromSeqText === undefined ? undefined : Number(fromSeqText);
  if (fromSeq !== undefined && !Number.isSafeInteger(fromSeq)) {
    logger.error('fromSeq must be an integer');
    return EXIT_ERROR;
  }

  const config = loadAuditVerifyConfigFromProcess();
  if (compare && config.anchorStorage === null) {
    logger.error('--anchors needs the anchor bucket: set the AUDIT_ANCHOR_S3_* variables');
    return EXIT_ERROR;
  }
  const pool = createPool({ ...config.database, poolMax: 1 }, (error) => {
    logFailure(logger, error, 'Idle database client error');
  });
  const database = new Database(pool, config.database.statementTimeoutMs);
  const anchors =
    compare && config.anchorStorage !== null ? new S3AuditAnchorStore(config.anchorStorage) : null;
  try {
    await assertRestrictedRuntimeRole(pool, 'audit');
    if (fromSeq !== undefined) {
      const result = await database.withTenant(tenantId, (transaction) =>
        verifyChain(transaction, tenantId, { fromSeq, logger }),
      );
      return result.ok ? EXIT_OK : EXIT_BROKEN;
    }
    const check = await checkChain(database, tenantId, { anchors });
    const failed = chainFailed(check);
    logger[failed ? 'error' : 'info'](
      {
        event: failed ? 'audit.chain.failed' : 'audit.chain.verified',
        ...chainCheckFields(tenantId, check),
      },
      failed ? 'Audit chain verification failed' : 'Audit chain verified',
    );
    if (failed) {
      return EXIT_BROKEN;
    }
    if (compare && check.anchorsCompared === 0) {
      logger.error('No anchor of this tenant was found: the chain was not compared with any');
      return EXIT_ERROR;
    }
    return EXIT_OK;
  } finally {
    anchors?.close();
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
