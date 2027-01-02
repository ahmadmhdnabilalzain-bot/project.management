/**
 * The nightly reconcile of the S-curve read model (design §12.2): every leaf is rebuilt from the
 * ledger. A row that was wrong although nothing was waiting to be applied is drift: it is logged as
 * an error, counted and repaired.
 */
import type { Database } from '../../../platform/database/database.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import type { JobContext, JobRun } from '../../../platform/jobs/define-job.js';
import { forEachProject } from '../../../platform/jobs/project-pass.js';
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

  return async (context: JobContext) => {
    const counts: Counts = { projects: 0, leaves: 0, built: 0, drift: 0, failed: 0 };
    const tenantId = await findTenant(database);
    if (tenantId === undefined) {
      logger.warn({ job: JOB }, 'no single tenant: nothing reconciled');
      return counts;
    }
    counts.projects = await forEachProject(database, tenantId, context, async (projectId, from) => {
      // By id, so that the position of a stop means the same at the next run.
      const leaves = await database.withScope({ tenantId, projectId }, (tx) =>
        repository.usedLeaves(tx, projectId),
      );
      let done = from ?? '';
      for (const wbsNodeId of leaves) {
        if (wbsNodeId <= done) continue;
        // A big project can outlast the job's time: it stops between two leaves.
        if (context.signal.aborted) return done;
        await reconcileLeaf(tenantId, projectId, wbsNodeId, counts);
        done = wbsNodeId;
      }
      return undefined;
    });
    return counts;
  };
}
