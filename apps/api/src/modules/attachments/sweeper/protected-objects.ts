import type { PinoLogger } from 'nestjs-pino';
import type { SweeperConfig } from '../../../config/process-config.js';
import type { Database } from '../../../platform/database/database.js';
import { S3ObjectStorage } from '../../../platform/storage/index.js';
import { sweepProtectedOrphans } from '../attachment.orphan-sweep.js';
import { SystemAttachmentRuntime } from '../attachment.runtime.js';
import { SweeperOrphanLookup } from './orphan-lookup.store.js';

type Logger = Pick<PinoLogger, 'info' | 'warn'>;

const COUNTS = [
  'examined',
  'deleted',
  'wouldDelete',
  'failed',
  'kept',
  'unrecognised',
  'unknownTenant',
] as const;

/**
 * One whole pass over the stored objects, batch after batch, for the orphans of shared records.
 * It only counts until `ATTACHMENT_ORPHAN_SWEEP=delete`. Returns how many deletes failed.
 */
export async function sweepProtectedObjects(
  config: Pick<SweeperConfig, 'orphanSweep' | 'storage'>,
  database: Database,
  logger: Logger,
): Promise<number> {
  if (config.orphanSweep === 'off' || config.storage === null) {
    const line = 'Orphaned objects of shared records not swept';
    if (config.orphanSweep === 'off') {
      logger.info({ reason: 'switched off' }, line);
    } else {
      logger.warn({ reason: 'no object storage is configured' }, line);
    }
    return 0;
  }
  const lookup = new SweeperOrphanLookup(database);
  const dryRun = config.orphanSweep === 'dry-run';
  const dependencies = {
    tenants: lookup,
    protectedFiles: lookup,
    storage: new S3ObjectStorage(config.storage),
    runtime: new SystemAttachmentRuntime(),
    // The pass has its own line, so a batch's line is left out.
    logger: { info: () => undefined, warn: logger.warn.bind(logger) } as Logger,
  };
  const totals = Object.fromEntries(COUNTS.map((count) => [count, 0])) as Record<
    (typeof COUNTS)[number],
    number
  >;
  let cursor: string | undefined;
  do {
    const report = await sweepProtectedOrphans(dependencies, { dryRun, cursor });
    for (const count of COUNTS) {
      totals[count] += report[count];
    }
    cursor = report.nextCursor;
  } while (cursor !== undefined);
  logger.info({ ...totals, dryRun: dryRun ? 1 : 0 }, 'Orphaned objects of shared records swept');
  return totals.failed;
}
