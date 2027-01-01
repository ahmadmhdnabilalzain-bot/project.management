/**
 * The notices before and after a due date (design section 3). No step happens when a date passes,
 * so a job looks. As `pm_timer` it lists what is coming, id, scope and date only, then acts inside
 * the claim's own scope, once for each claim, kind and date.
 */
import { paymentClaimReminderDueV1 } from '@pm/contracts';
import type { Pool } from 'pg';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { systemClock, type Clock } from '../../platform/events/clock.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { Outbox } from '../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../platform/jobs/define-job.js';
import type { Database } from '../../platform/database/database.js';
import { REMIND_DAYS_BEFORE } from './domain/due-dates.js';
import * as repository from './payment-claim.repository.js';
import { paymentClaimNotice } from './persistence/schema.js';

/** Most claims one run looks at; the next run goes on. */
const BATCH = 500;

export interface DueClaim {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly owner_org_id: string;
  readonly contract_id: string;
  readonly due_on: string;
  readonly reminder: 'due_soon' | 'late';
}

/** $1 today, $2 the last date to remind of, $3 the batch, $4 and $5 the last one looked at. */
export const DUE_CLAIMS_SQL = `
  select due.* from (
    select id, tenant_id, project_id, owner_org_id, contract_id, due_on::text as due_on,
           case when due_on < $1::date then 'late' else 'due_soon' end as reminder
      from payment_claim
     where stage not in ('draft', 'paid') and due_on is not null and due_on <= $2::date
  ) due
   where not exists (
     select 1 from payment_claim_notice n
      where n.tenant_id = due.tenant_id and n.claim_id = due.id
        and n.reminder = due.reminder and n.due_on = due.due_on::date)
     and ($4::date is null or (due.due_on::date, due.id) > ($4::date, $5::uuid))
   order by due.due_on, due.id
   limit $3`;

/** The claims that are owed a notice for their date and have not had it in an earlier run. */
export type ListDue = (
  today: string,
  soon: string,
  limit: number,
  after?: Pick<DueClaim, 'due_on' | 'id'>,
) => Promise<readonly DueClaim[]>;

export interface ReminderDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listDue: ListDue;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error'>;
  readonly batch?: number;
}

/**
 * Who writes the notice: the contractor while it is active, else the employer, who must still hear
 * of a late claim. A suspended contractor reads the contract itself. One that left the project
 * reads nothing any more, and the host finds the employer for it.
 */
async function actingCompany(
  database: ReminderDependencies['database'],
  claim: DueClaim,
): Promise<string | undefined> {
  const scope = { tenantId: claim.tenant_id, projectId: claim.project_id };
  const { active, host } = await database.withScope(scope, async (tx) => ({
    active: await repository.activeCompanies(tx, claim.project_id),
    host: await repository.hostCompany(tx, claim.project_id),
  }));
  if (active.includes(claim.owner_org_id)) return claim.owner_org_id;
  for (const partyOrgId of [claim.owner_org_id, host]) {
    if (partyOrgId === undefined) continue;
    const contracts = await database.withScope({ ...scope, partyOrgId }, (tx) =>
      repository.contractsOf(tx, [claim.contract_id]),
    );
    const employer = contracts.get(claim.contract_id)?.employer?.organisationId;
    if (employer !== undefined) return active.includes(employer) ? employer : undefined;
  }
  return undefined;
}

/** Writes the notice and its event once; `false` when it was written before. */
async function remind(deps: ReminderDependencies, claim: DueClaim): Promise<boolean> {
  const scope = { tenantId: claim.tenant_id, projectId: claim.project_id };
  const acting = await actingCompany(deps.database, claim);
  if (acting === undefined) return false;
  return deps.database.withScope({ ...scope, partyOrgId: acting }, async (tx) => {
    const stored = await repository.findClaim(tx, claim.id, { lock: true });
    // Paid or moved since it was listed: the next run judges the new date.
    if (stored === undefined || stored.stage === 'paid' || stored.dueOn !== claim.due_on) {
      return false;
    }
    const written = await tx
      .insert(paymentClaimNotice)
      .values({
        tenantId: claim.tenant_id,
        projectId: claim.project_id,
        claimId: claim.id,
        reminder: claim.reminder,
        dueOn: claim.due_on,
        at: deps.clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: paymentClaimNotice.id });
    const [notice] = written;
    if (notice === undefined) return false;
    await deps.outbox.emit(tx, paymentClaimReminderDueV1, {
      aggregateId: notice.id,
      aggregateVersion: 1,
      projectId: claim.project_id,
      actor: { type: 'organisation', id: acting },
      payload: {
        claim_id: claim.id,
        contractor_org_id: claim.owner_org_id,
        reminder: claim.reminder,
      },
    });
    return true;
  });
}

export function reminderRun(deps: ReminderDependencies): JobRun {
  return async ({ signal }) => {
    const today = dubaiDateOf(deps.clock.now());
    const soon = addDays(today, REMIND_DAYS_BEFORE);
    const batch = deps.batch ?? BATCH;
    const counts = { examined: 0, sent: 0, failed: 0 };
    let due: readonly DueClaim[] = [];
    // Page by page to the end: a claim nobody can act for must not hold up the ones behind it.
    do {
      due = await deps.listDue(today, soon, batch, due.at(-1));
      for (const claim of due) {
        if (signal.aborted) return counts;
        counts.examined += 1;
        try {
          if (await remind(deps, claim)) counts.sent += 1;
        } catch (error) {
          // One claim that cannot be handled must not hold back the others; the next run retries.
          counts.failed += 1;
          deps.logger.error(
            { claimId: claim.id, reminder: claim.reminder, err: error },
            'A claim notice could not be sent',
          );
        }
      }
    } while (due.length === batch);
    return counts;
  };
}

/** The listing as `pm_timer` runs it. */
export const listDueAs =
  (pool: Pick<Pool, 'query'>): ListDue =>
  async (today, soon, limit, after) => {
    const at = [after?.due_on ?? null, after?.id ?? null];
    const { rows } = await pool.query<DueClaim>(DUE_CLAIMS_SQL, [today, soon, limit, ...at]);
    return rows;
  };

export const paymentClaimReminderJob = defineJob({
  name: 'payment-claims.reminders',
  module: 'payment-claims',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listDue = listDueAs(timers.pool);
    const outbox = new Outbox();
    return { run: reminderRun({ database, listDue, outbox, clock: systemClock, logger }) };
  },
});
