/**
 * Lateness is a date passing, which no step announces (design `blocker-register.md` section 7), so
 * a job looks. As `pm_timer` it lists ids, then acts inside each blocker's own project scope.
 */
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { Outbox } from '../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../platform/jobs/define-job.js';
import { emitLate } from './blocker.events.js';
import {
  type LateBlocker,
  type ListLate,
  listLateAs,
  takeLateNotice,
} from './blocker.late.repository.js';
import { BlockerRepository } from './blocker.repository.js';

export { listLateAs };

/** Most blockers one page holds; the run goes on to the next. */
const BATCH = 500;

export interface LateBlockersDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listLate: ListLate;
  readonly outbox: Outbox;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error'>;
  readonly batch?: number;
}

const repository = new BlockerRepository();

/** Records the notice and its event together; `false` when there was nothing to report. */
function report(
  { database, outbox, clock }: LateBlockersDependencies,
  late: LateBlocker,
  today: string,
): Promise<boolean> {
  const scope = { tenantId: late.tenant_id, projectId: late.project_id };
  return database.withScope(scope, async (tx) => {
    const noticeId = await takeLateNotice(tx, late, today, clock.now());
    if (noticeId === undefined) return false;
    const blocker = await repository.findStored(tx, late.project_id, late.id);
    await emitLate(outbox, tx, blocker, noticeId);
    return true;
  });
}

export function lateBlockersRun(deps: LateBlockersDependencies): JobRun {
  return async ({ signal }) => {
    const today = dubaiDateOf(deps.clock.now());
    const batch = deps.batch ?? BATCH;
    const counts = { examined: 0, marked: 0, failed: 0 };
    let page: readonly LateBlocker[] = [];
    // To the end: one that keeps failing must not hold up the ones behind it.
    do {
      page = await deps.listLate(today, batch, page.at(-1));
      for (const late of page) {
        if (signal.aborted) return counts;
        counts.examined += 1;
        try {
          if (await report(deps, late, today)) counts.marked += 1;
        } catch (error) {
          counts.failed += 1;
          deps.logger.error(
            { blockerId: late.id, err: error },
            'A late blocker could not be reported',
          );
        }
      }
    } while (page.length === batch);
    return counts;
  };
}

export const lateBlockersJob = defineJob({
  name: 'blockers.late',
  module: 'blockers',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listLate = listLateAs(timers.pool);
    const outbox = new Outbox();
    return { run: lateBlockersRun({ database, listLate, outbox, clock: systemClock, logger }) };
  },
});
