/**
 * The reminders before a due date (design §2.5): the project's offsets in working days. No step
 * happens when a day comes, so a job looks. As `pm_timer` it lists the open decisions, ids and dates
 * only, then acts inside the decision's own scope, once for each decision, date and offset. None is
 * sent while a question of the company asked is open: the reply is what is awaited then.
 */
import { clientDecisionReminderDueV1, DECISION_SETTING_DEFAULTS } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import { addDays, civilDate, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { workingDaysBefore } from '../../platform/calendar/working-calendar.js';
import type { Database } from '../../platform/database/database.js';
import {
  clientDecisionReminders,
  clientDecisionSettings,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { systemClock, type Clock } from '../../platform/events/clock.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { Outbox } from '../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../platform/jobs/define-job.js';
import { DecisionRepository } from './decision.repository.js';
import { activeCompanies } from './readers-on-activation.consumer.js';

/** Most decisions one query returns; the next page follows in the same run. */
const BATCH = 500;
/** Calendar days ahead that hold the longest offset a project sets, holidays included. */
const HORIZON_DAYS = 120;

export interface AwaitedDecision {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly owner_org_id: string;
  readonly addressed_org_id: string;
  readonly due_on: string;
  /** The smallest offset already sent for this date; null before the first. */
  readonly sent_offset: number | null;
}

/** $1 today, $2 the last date looked at, $3 the batch, $4 and $5 the last one seen. */
export const AWAITED_DECISIONS_SQL = `
  select d.id, d.tenant_id, d.project_id, d.owner_org_id, d.addressed_org_id,
         d.due_on::text as due_on,
         (select min(r.offset_days) from client_decision_reminders r
           where r.tenant_id = d.tenant_id and r.decision_id = d.id and r.due_on = d.due_on)
           as sent_offset
    from client_decisions d
   where d.status = 'open' and d.question_open_since is null
     and d.due_on >= $1::date and d.due_on <= $2::date
     and ($4::date is null or (d.due_on, d.id) > ($4::date, $5::uuid))
   order by d.due_on, d.id
   limit $3`;

export type ListAwaited = (
  today: string,
  until: string,
  limit: number,
  after?: Pick<AwaitedDecision, 'due_on' | 'id'>,
) => Promise<readonly AwaitedDecision[]>;

export interface DecisionReminderDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listAwaited: ListAwaited;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error'>;
}

const calendars = new CalendarService(new DrizzleCalendarSettings());

/** The nearest offset whose day has come, or undefined while none has. */
async function offsetDue(
  tx: TenantTransaction,
  projectId: string,
  dueOn: string,
  today: string,
): Promise<number | undefined> {
  const [settings] = await tx
    .select({ offsets: clientDecisionSettings.reminderOffsetsWorkingDays })
    .from(clientDecisionSettings)
    .where(eq(clientDecisionSettings.projectId, projectId));
  const offsets = settings?.offsets ?? DECISION_SETTING_DEFAULTS.reminderOffsetsWorkingDays;
  const calendar = await calendars.forTenant(tx);
  return offsets
    .filter((offset) => workingDaysBefore(calendar, civilDate(dueOn), offset) <= today)
    .sort((a, b) => a - b)[0];
}

/** Writes the reminder and its event once; `false` when none is owed. */
async function remind(
  deps: DecisionReminderDependencies,
  awaited: AwaitedDecision,
  today: string,
): Promise<boolean> {
  const scope = { tenantId: awaited.tenant_id, projectId: awaited.project_id };
  const active = await deps.database.withScope(scope, (tx) =>
    activeCompanies(tx, awaited.project_id),
  );
  // Nobody to remind while the company asked is suspended.
  if (!active.includes(awaited.addressed_org_id)) return false;
  // A suspended company writes nothing: the company asked then writes its own reminder.
  const acting = active.includes(awaited.owner_org_id)
    ? awaited.owner_org_id
    : awaited.addressed_org_id;
  return deps.database.withScope({ ...scope, partyOrgId: acting }, async (tx) => {
    const repository = new DecisionRepository();
    await repository.lock(tx, awaited.id);
    const stored = await repository.findById(tx, awaited.id);
    // Decided, questioned or re-dated since it was listed: the next run judges again.
    if (stored?.status !== 'open' || stored.questionOpenSince !== null) return false;
    if (stored.dueOn !== awaited.due_on) return false;
    const offset = await offsetDue(tx, awaited.project_id, stored.dueOn, today);
    if (offset === undefined) return false;
    if (awaited.sent_offset !== null && awaited.sent_offset <= offset) return false;
    const [reminder] = await tx
      .insert(clientDecisionReminders)
      .values({
        tenantId: awaited.tenant_id,
        projectId: awaited.project_id,
        decisionId: awaited.id,
        dueOn: stored.dueOn,
        offsetDays: offset,
        at: deps.clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: clientDecisionReminders.id });
    if (reminder === undefined) return false;
    await deps.outbox.emit(tx, clientDecisionReminderDueV1, {
      aggregateId: reminder.id,
      aggregateVersion: 1,
      projectId: awaited.project_id,
      actor: { type: 'organisation', id: acting },
      payload: {
        decision_id: awaited.id,
        owner_org_id: awaited.owner_org_id,
        offset_days: offset,
      },
    });
    return true;
  });
}

export function decisionReminderRun(deps: DecisionReminderDependencies): JobRun {
  return async ({ signal }) => {
    const today = dubaiDateOf(deps.clock.now());
    const until = addDays(today, HORIZON_DAYS);
    const counts = { examined: 0, sent: 0, failed: 0 };
    let page: readonly AwaitedDecision[] = [];
    do {
      page = await deps.listAwaited(today, until, BATCH, page.at(-1));
      for (const awaited of page) {
        if (signal.aborted) return counts;
        counts.examined += 1;
        try {
          if (await remind(deps, awaited, today)) counts.sent += 1;
        } catch (error) {
          // One decision that cannot be handled must not hold back the others; the next run retries.
          counts.failed += 1;
          deps.logger.error(
            { decisionId: awaited.id, err: error },
            'A decision reminder could not be sent',
          );
        }
      }
    } while (page.length === BATCH);
    return counts;
  };
}

/** The listing as `pm_timer` runs it. */
export const listAwaitedAs =
  (pool: Pick<Pool, 'query'>): ListAwaited =>
  async (today, until, limit, after) => {
    const at = [after?.due_on ?? null, after?.id ?? null];
    const { rows } = await pool.query<AwaitedDecision>(AWAITED_DECISIONS_SQL, [
      today,
      until,
      limit,
      ...at,
    ]);
    return rows;
  };

export const decisionReminderJob = defineJob({
  name: 'client-decisions.reminders',
  module: 'client-decisions',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listAwaited = listAwaitedAs(timers.pool);
    const outbox = new Outbox();
    const clock = systemClock;
    return { run: decisionReminderRun({ database, listAwaited, outbox, clock, logger }) };
  },
});
