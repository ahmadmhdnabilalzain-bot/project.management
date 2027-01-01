/**
 * The two notices of a visit's period (L-061). Nothing happens when a day comes, so a job looks.
 * As `pm_timer` it lists booked periods that are open, ids and dates only, then acts inside the
 * project's own scope, once for each visit, notice and pair of dates.
 */
import type { Pool } from 'pg';
import { addDays, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import { systemClock, type Clock } from '../../../platform/events/clock.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';
import { DEFAULT_VISIT_NOTICE_DAYS, windowNoticesDue } from '../domain/visit-window.js';
import { AuthorityRegisterRepository } from '../register/authority-register.repository.js';
import { AuthorityVisitRepository } from './inspection.repository.js';
import { sendVisitNotice } from './visit-notice.js';

/** Most visits one page holds; the run goes on to the last one. */
const BATCH = 500;
/** The longest notice a project can ask for. */
const LONGEST_NOTICE_DAYS = 30;

export interface OpenPeriod {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly host_org_id: string;
  readonly window_end: string;
}

/** $1 today, $2 the last end date worth warning of, $3 the batch, $4 and $5 the last one read. */
export const OPEN_PERIODS_SQL = `
  select v.id, v.tenant_id, v.project_id, v.host_org_id, v.window_end::text as window_end
    from authority_inspections v
   where v.status = 'scheduled' and v.scheduled_start is null
     and v.window_start <= $1::date and v.window_end >= $1::date
     and exists (
       select 1 from (values ('window_open'), ('window_ending')) kind(notice)
        where (kind.notice = 'window_open' or v.window_end <= $2::date)
          and not exists (
            select 1 from authority_visit_notices n
             where n.tenant_id = v.tenant_id and n.inspection_id = v.id and n.notice = kind.notice
               and n.window_start = v.window_start and n.window_end = v.window_end))
     and ($4::date is null or (v.window_end, v.id) > ($4::date, $5::uuid))
   order by v.window_end, v.id
   limit $3`;

export type ListOpenPeriods = (
  today: string,
  lastEnd: string,
  limit: number,
  after?: Pick<OpenPeriod, 'window_end' | 'id'>,
) => Promise<readonly OpenPeriod[]>;

export interface VisitNoticeDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listOpen: ListOpenPeriods;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error'>;
  readonly batch?: number;
}

/** How many notices of this visit were written now. */
function notify(deps: VisitNoticeDependencies, due: OpenPeriod, today: string): Promise<number> {
  const scope = { tenantId: due.tenant_id, projectId: due.project_id };
  const visits = new AuthorityVisitRepository();
  return deps.database.withScope(scope, async (tx) => {
    const visit = await visits.find(tx, due.project_id, due.id, { lock: true });
    // Held, called off or booked again since it was listed.
    if (visit?.status !== 'scheduled' || visit.scheduledStart !== null) return 0;
    const { windowStart, windowEnd } = visit;
    if (windowStart === null || windowEnd === null) return 0;
    const profile = await new AuthorityRegisterRepository().profile(tx, due.project_id);
    const days = profile?.visitNoticeDays ?? DEFAULT_VISIT_NOTICE_DAYS;
    const actor = { type: 'organisation', id: due.host_org_id } as const;
    let sent = 0;
    for (const notice of windowNoticesDue({ windowStart, windowEnd }, today, days)) {
      const written = await sendVisitNotice(tx, deps.outbox, actor, {
        ...scope,
        inspectionId: due.id,
        notice,
        windowStart,
        windowEnd,
      });
      if (written) sent += 1;
    }
    return sent;
  });
}

export function visitNoticeRun(deps: VisitNoticeDependencies): JobRun {
  return async ({ signal }) => {
    const today = dubaiDateOf(deps.clock.now());
    const lastEnd = addDays(today, LONGEST_NOTICE_DAYS);
    const batch = deps.batch ?? BATCH;
    const counts = { examined: 0, sent: 0, failed: 0 };
    let page: readonly OpenPeriod[] = [];
    do {
      page = await deps.listOpen(today, lastEnd, batch, page.at(-1));
      for (const due of page) {
        if (signal.aborted) return counts;
        counts.examined += 1;
        try {
          counts.sent += await notify(deps, due, today);
        } catch (error) {
          // One visit that cannot be handled must not hold back the others; the next run retries.
          counts.failed += 1;
          deps.logger.error({ inspectionId: due.id, err: error }, 'A visit notice was not sent');
        }
      }
    } while (page.length === batch);
    return counts;
  };
}

/** The listing as `pm_timer` runs it. */
export const listOpenAs =
  (pool: Pick<Pool, 'query'>): ListOpenPeriods =>
  async (today, lastEnd, limit, after) => {
    const at = [after?.window_end ?? null, after?.id ?? null];
    const { rows } = await pool.query<OpenPeriod>(OPEN_PERIODS_SQL, [today, lastEnd, limit, ...at]);
    return rows;
  };

export const authorityVisitNoticeJob = defineJob({
  name: 'authority-approvals.visit-notices',
  module: 'authority-approvals',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listOpen = listOpenAs(timers.pool);
    const outbox = new Outbox();
    return { run: visitNoticeRun({ database, listOpen, outbox, clock: systemClock, logger }) };
  },
});
