/**
 * Closes a tender at its deadline (design `tender.md` 4.6 step 1). No request happens when a time
 * passes, so a job looks: as `pm_timer` it lists the tenders that are due, ids only, then asks the
 * database to close each one. `close_due_tender()` decides by its own clock under the tender's lock,
 * so a run that is early, repeated or late changes nothing it should not.
 */
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';

/** Most tenders one run closes; the next run goes on. */
const BATCH = 500;

export interface DueTender {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
}

/** $1 the batch. */
export const DUE_TENDERS_SQL = `
  select id, tenant_id, project_id from tenders
   where status = 'issued' and bid_deadline <= now()
   order by bid_deadline, id
   limit $1`;

export type ListDueTenders = (limit: number) => Promise<readonly DueTender[]>;

/** The listing as `pm_timer` runs it. */
export const listDueTendersAs =
  (pool: Pick<Pool, 'query'>): ListDueTenders =>
  async (limit) =>
    (await pool.query<DueTender>(DUE_TENDERS_SQL, [limit])).rows;

export interface ClosingDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listDue: ListDueTenders;
  readonly audit: AuditWriter;
  readonly logger: Pick<EventLogger, 'error'>;
}

/** `false` when the database did not close it: another run did, or the clock says not yet. */
async function close(deps: ClosingDependencies, tender: DueTender): Promise<boolean> {
  const scope = { tenantId: tender.tenant_id, projectId: tender.project_id };
  return deps.database.withScope(scope, async (tx) => {
    const { rows } = await tx.execute<{ lapsed: number | null }>(
      sql`select close_due_tender(${tender.id}::uuid) as lapsed`,
    );
    const lapsed = rows[0]?.lapsed ?? null;
    if (lapsed === null) return false;
    await deps.audit.record(tx, {
      actorType: 'system',
      action: 'tender.closed',
      recordType: 'tender',
      recordId: tender.id,
      after: { lapsedInvitations: lapsed },
    });
    return true;
  });
}

export function closingRun(deps: ClosingDependencies): JobRun {
  return async ({ signal }) => {
    const counts = { examined: 0, closed: 0, failed: 0 };
    for (const tender of await deps.listDue(BATCH)) {
      if (signal.aborted) break;
      counts.examined += 1;
      try {
        if (await close(deps, tender)) counts.closed += 1;
      } catch (error) {
        // One tender that cannot be closed must not hold back the others; the next run retries.
        counts.failed += 1;
        deps.logger.error({ tenderId: tender.id, err: error }, 'A tender could not be closed');
      }
    }
    return counts;
  };
}

export const tenderClosingJob = defineJob({
  name: 'tendering.closing',
  module: 'tendering',
  // A bid is refused by the deadline itself; this only moves the tender on, so minutes are enough.
  everyMs: 60_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listDue = listDueTendersAs(timers.pool);
    return { run: closingRun({ database, listDue, audit: new AuditWriter(), logger }) };
  },
});
