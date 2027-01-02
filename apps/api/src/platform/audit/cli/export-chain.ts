import { pino } from 'pino';
import { z } from 'zod';
import { loadAuditVerifyConfigFromProcess } from '../../../config/process-config.js';
import { createPool } from '../../database/create-pool.js';
import { Database } from '../../database/database.js';
import { assertRestrictedRuntimeRole } from '../../database/runtime-role.js';
import { exportChain, type ExportedEntry } from '../export-chain.js';
import { logFailure } from './log-failure.js';

/**
 * `audit:export <tenant-uuid> [--after <seq>]`
 *
 * Writes the tenant's audit entries to standard output, one JSON object per line, as the read-only
 * audit role (AUDIT_VERIFY_DATABASE_URL). Everything else it says goes to standard error. Exit
 * code 0: written, and the links hold. 1: written, but the chain is broken. 2: bad usage, no entry
 * at all for this tenant, or it could not be read or written.
 */
const EXIT_OK = 0;
const EXIT_BROKEN = 1;
const EXIT_ERROR = 2;
const FIRST_ARGUMENT = 2;
const STANDARD_ERROR = 2;

const argumentsSchema = z.union([
  z.tuple([z.uuid()]).transform(([tenantId]) => ({ tenantId, afterSeq: 0 })),
  z
    .tuple([z.uuid(), z.literal('--after'), z.string().regex(/^\d{1,15}$/)])
    .transform(([tenantId, , after]) => ({ tenantId, afterSeq: Number(after) })),
]);

const writeLine = (entry: ExportedEntry): Promise<void> =>
  new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(entry)}\n`, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });

async function main(): Promise<number> {
  const logger = pino(
    { messageKey: 'message', base: { service: 'audit-export' } },
    pino.destination({ fd: STANDARD_ERROR, sync: true }),
  );
  const parsed = argumentsSchema.safeParse(process.argv.slice(FIRST_ARGUMENT));
  if (!parsed.success) {
    logger.error('Usage: audit:export <tenant-uuid> [--after <seq>]');
    return EXIT_ERROR;
  }
  const { tenantId, afterSeq } = parsed.data;
  const config = loadAuditVerifyConfigFromProcess();
  const pool = createPool({ ...config.database, poolMax: 1 }, (error) => {
    logFailure(logger, error, 'Idle database client error');
  });
  // A receiver that goes away is reported by the failed write, not by an unhandled event.
  process.stdout.on('error', (error) => {
    logFailure(logger, error, 'Standard output failed');
  });
  try {
    await assertRestrictedRuntimeRole(pool);
    const database = new Database(pool, config.database.statementTimeoutMs);
    const { written, lastSeq, broken } = await exportChain(database, tenantId, {
      afterSeq,
      write: writeLine,
    });
    if (broken !== null) {
      logger.error({ event: 'audit.export.chain_broken', tenantId, ...broken }, 'Chain broken');
      return EXIT_BROKEN;
    }
    if (written === 0 && afterSeq === 0) {
      logger.error({ tenantId }, 'No entry for this tenant: check the id');
      return EXIT_ERROR;
    }
    logger.info(
      { event: 'audit.export.done', tenantId, written, lastSeq },
      'Audit entries written',
    );
    return EXIT_OK;
  } finally {
    await pool.end();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logFailure(
      pino({ messageKey: 'message' }, pino.destination(STANDARD_ERROR)),
      error,
      'Export failed',
    );
    process.exitCode = EXIT_ERROR;
  });
