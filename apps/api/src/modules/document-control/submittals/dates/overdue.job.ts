/**
 * A returned submittal whose date passed is told of: on the first day late and then once a week
 * (design §3.3). Nothing changes state because time passed, so a job looks. As `pm_timer` it lists
 * ids and dates only, then acts inside the record's own scope.
 */
import { submittalResubmitOverdueV1 } from '@pm/contracts';
import type { Pool } from 'pg';
import { dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import type { Database } from '../../../../platform/database/database.js';
import { submittalDateNotices } from '../../../../platform/database/schema/index.js';
import { type Clock, systemClock } from '../../../../platform/events/clock.js';
import type { EventLogger } from '../../../../platform/events/observability/ports.js';
import { Outbox } from '../../../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../../../platform/jobs/define-job.js';
import { InstanceRepository } from '../../../platform/workflow/index.js';
import { SubmittalRepository } from '../submittal.repository.js';
import { SubmittalDateRepository } from './date.repository.js';
import { reviewerCompany } from './reviewer-company.js';

/** Most rows one page of a run looks at. */
const BATCH = 500;
const DAYS_PER_WEEK = 7;

export interface LateRevision {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly submittal_id: string;
  readonly owner_org_id: string;
  readonly due_on: string;
  readonly week_no: number;
}

/** $1 today in the UAE, $2 the batch, $3 and $4 the last one looked at. */
export const LATE_REVISIONS_SQL = `
  select late.* from (
    select r.id, r.tenant_id, r.project_id, r.submittal_id, r.owner_org_id,
           due.on_day::text as due_on, ($1::date - due.on_day - 1) / ${DAYS_PER_WEEK} as week_no
      from submittal_revisions r
      join submittals s on s.id = r.submittal_id and s.deleted_at is null
       and (s.withdrawn_at is null or s.withdrawn_at < r.created_at)
     cross join lateral (
       select coalesce(
         (select e.date_after from submittal_date_events e
           where e.revision_id = r.id and e.kind in ('resubmit_by_set', 'extension_granted')
           order by e.seq desc limit 1),
         r.resubmission_due_on) as on_day) due
     where r.state in ('returned', 'rejected') and r.resubmission_due_on < $1::date
       and due.on_day < $1::date
       and not exists (
         select 1 from submittal_revisions newer
          where newer.submittal_id = r.submittal_id and newer.revision_no > r.revision_no
            and newer.state not in ('draft', 'discarded'))
  ) late
   where not exists (
     select 1 from submittal_date_notices n
      where n.revision_id = late.id and n.due_on = late.due_on::date and n.week_no = late.week_no)
     and ($3::date is null or (late.due_on::date, late.id) > ($3::date, $4::uuid))
   order by late.due_on, late.id
   limit $2`;

export type ListOverdue = (
  today: string,
  limit: number,
  after?: Pick<LateRevision, 'due_on' | 'id'>,
) => Promise<readonly LateRevision[]>;

export interface OverdueDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listDue: ListOverdue;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error'>;
  readonly batch?: number;
}

const submittals = new SubmittalRepository();
const dates = new SubmittalDateRepository();
const instances = new InstanceRepository();

/** The submitter writes the notice; where it is suspended, the reviewer who waits for it does. */
async function actingCompany(
  deps: OverdueDependencies,
  late: LateRevision,
): Promise<string | undefined> {
  const scope = { tenantId: late.tenant_id, projectId: late.project_id };
  return deps.database.withScope({ ...scope, partyOrgId: late.owner_org_id }, async (tx) => {
    if (await submittals.isWorkingParty(tx, late.project_id, late.owner_org_id)) {
      return late.owner_org_id;
    }
    const sent = await dates.latestSent(tx, late.submittal_id);
    const reviewer = sent === null ? null : await reviewerCompany(tx, instances, sent);
    if (reviewer === null) return undefined;
    return (await submittals.isWorkingParty(tx, late.project_id, reviewer)) ? reviewer : undefined;
  });
}

/** Writes the notice and its event once; `false` when there is nothing left to tell. */
async function tell(deps: OverdueDependencies, late: LateRevision): Promise<boolean> {
  const acting = await actingCompany(deps, late);
  if (acting === undefined) return false;
  const scope = { tenantId: late.tenant_id, projectId: late.project_id, partyOrgId: acting };
  return deps.database.withScope(scope, async (tx) => {
    const sent = await dates.latestSent(tx, late.submittal_id);
    // Sent again or moved since it was listed: the next run judges what is there now.
    if (sent?.id !== late.id || sent.resubmissionCurrent !== late.due_on) return false;
    const [notice] = await tx
      .insert(submittalDateNotices)
      .values({
        tenantId: late.tenant_id,
        projectId: late.project_id,
        revisionId: late.id,
        dueOn: late.due_on,
        weekNo: late.week_no,
        at: deps.clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: submittalDateNotices.id });
    if (notice === undefined) return false;
    await deps.outbox.emit(tx, submittalResubmitOverdueV1, {
      aggregateId: notice.id,
      aggregateVersion: 1,
      projectId: late.project_id,
      actor: { type: 'organisation', id: acting },
      payload: {
        submittal_id: late.submittal_id,
        owner_org_id: late.owner_org_id,
        due_on: late.due_on,
        week: late.week_no,
      },
    });
    return true;
  });
}

export function overdueRun(deps: OverdueDependencies): JobRun {
  return async ({ signal }) => {
    const today = dubaiDateOf(deps.clock.now());
    const batch = deps.batch ?? BATCH;
    const counts = { examined: 0, sent: 0, failed: 0 };
    let due: readonly LateRevision[] = [];
    // Page by page to the end: a record nobody can act for must not hold up the ones behind it.
    do {
      due = await deps.listDue(today, batch, due.at(-1));
      for (const late of due) {
        if (signal.aborted) return counts;
        counts.examined += 1;
        try {
          if (await tell(deps, late)) counts.sent += 1;
        } catch (error) {
          // One record that fails must not hold back the others; the next run retries it.
          counts.failed += 1;
          deps.logger.error(
            { revisionId: late.id, weekNo: late.week_no, err: error },
            'A late resubmission could not be told of',
          );
        }
      }
    } while (due.length === batch);
    return counts;
  };
}

/** The listing as `pm_timer` runs it. */
export const listOverdueAs =
  (pool: Pick<Pool, 'query'>): ListOverdue =>
  async (today, limit, after) => {
    const at = [after?.due_on ?? null, after?.id ?? null];
    const { rows } = await pool.query<LateRevision>(LATE_REVISIONS_SQL, [today, limit, ...at]);
    return rows;
  };

export const submittalOverdueJob = defineJob({
  name: 'document-control.resubmissions-overdue',
  module: 'document-control',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listDue = listOverdueAs(timers.pool);
    const outbox = new Outbox();
    return { run: overdueRun({ database, listDue, outbox, clock: systemClock, logger }) };
  },
});
