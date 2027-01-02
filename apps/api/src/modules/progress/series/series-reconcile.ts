/**
 * The nightly reconcile of the S-curve read model (design §12.2): every leaf is rebuilt from the
 * ledger. A row that was wrong although nothing was waiting to be applied is drift: it is logged as
 * an error, counted and repaired.
 */
import { asc } from 'drizzle-orm';
import { projects } from '../../../platform/database/schema/index.js';
import type { Database } from '../../../platform/database/database.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import type { JobContext, JobRun } from '../../../platform/jobs/define-job.js';
import { type LeafRebuild, rebuildLeaf } from './series-build.js';
import { SeriesRepository } from './series.repository.js';

const JOB = 'progress.series-reconcile';
/** A change older than this is not one that the consumer has still to apply. */
const PENDING_MS = 3_600_000;

type Counts = Record<'projects' | 'leaves' | 'built' | 'drift' | 'failed', number>;

function isDrift({ outcome, previous, newestAt }: LeafRebuild, now: Date): boolean {
  if (outcome !== 'changed' || previous === null) return false;
  if (newestAt === null || newestAt <= previous.computedAt) return true;
  return now.getTime() - newestAt.getTime() > PENDING_MS;
}

export interface SeriesReconcileOptions {
  readonly now?: () => Date;
  /** The tenant to reconcile; the one of the installation unless a test names it. */
  readonly findTenant?: (database: Database) => Promise<string | undefined>;
}

export function seriesReconcileRun(
  database: Database,
  logger: EventLogger,
  { now = () => new Date(), findTenant = tenantOfInstallation }: SeriesReconcileOptions = {},
): JobRun {
  const repository = new SeriesRepository();

  /** One failure stays with its leaf: the rest of the installation goes on. */
  const reconcileLeaf = async (
    tenantId: string,
    projectId: string,
    wbsNodeId: string,
    counts: Counts,
  ): Promise<void> => {
    const where = { job: JOB, projectId, wbsNodeId };
    try {
      const result = await database.withScope({ tenantId, projectId }, (tx) =>
        rebuildLeaf(tx, { tenantId, projectId, wbsNodeId }, repository),
      );
      counts.leaves += 1;
      if (result.outcome === 'built') counts.built += 1;
      if (!isDrift(result, now())) return;
      counts.drift += 1;
      logger.error(
        { ...where, code: 'PROGRESS_READMODEL_DRIFT' },
        'the progress series differed from the ledger and was repaired',
      );
    } catch (error) {
      counts.failed += 1;
      logger.warn(
        { ...where, code: 'PROGRESS_RECONCILE_FAILED', cause: errorClassName(error) },
        'the progress series could not be reconciled; it is tried again at the next run',
      );
    }
  };

  return async ({ signal, state }: JobContext) => {
    const counts: Counts = { projects: 0, leaves: 0, built: 0, drift: 0, failed: 0 };
    const tenantId = await findTenant(database);
    if (tenantId === undefined) {
      logger.warn({ job: JOB }, 'no single tenant: nothing reconciled');
      return counts;
    }
    const all = await database.withTenant(tenantId, (tx) =>
      tx.select({ id: projects.id }).from(projects).orderBy(asc(projects.id)),
    );
    const after = await state.read();
    let reached = after;
    for (const { id: projectId } of all) {
      if (after !== undefined && projectId <= after) continue;
      if (signal.aborted) {
        await state.write(reached);
        return counts;
      }
      const leaves = await database.withScope({ tenantId, projectId }, (tx) =>
        repository.usedLeaves(tx, projectId),
      );
      for (const wbsNodeId of leaves) {
        await reconcileLeaf(tenantId, projectId, wbsNodeId, counts);
      }
      counts.projects += 1;
      reached = projectId;
    }
    await state.write(undefined);
    return counts;
  };
}
