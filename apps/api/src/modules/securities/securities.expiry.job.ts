/**
 * The warnings before a bond or a policy expires (R-24). No step happens as a date nears, so a job
 * looks. As `pm_timer` it lists ids, scope and dates only; then it acts inside the contract's own
 * scope as one of its active parties, once for each record, warning and expiry date.
 */
import { EXPIRY_WARNING_DAYS, expiryWarning, securityExpiryDueV1 } from '@pm/contracts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Pool } from 'pg';
import {
  addDays,
  civilDate,
  type CivilDate,
  daysBetween,
  dubaiDateOf,
} from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import { systemClock, type Clock } from '../../platform/events/clock.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { Outbox } from '../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../platform/jobs/define-job.js';
import { contractParties } from '../contracts/index.js';
import { expiryNotice } from './persistence/schema.js';
import { BOND, POLICY, type SecurityTypeName } from './security-type.js';

/** Most records one run reads at a time; it goes on page by page. */
const BATCH = 500;
/** The furthest ahead a warning is owed. */
const HORIZON_DAYS = Math.max(...EXPIRY_WARNING_DAYS);

export interface ExpiringSecurity {
  readonly security_type: SecurityTypeName;
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly contract_id: string;
  readonly expires_on: string;
  /** The warnings already sent for this expiry date. */
  readonly sent: readonly string[];
}

/** $1 today, $2 the last expiry to look at, $3 the batch, $4 and $5 the last one looked at. */
export const EXPIRING_SECURITIES_SQL = `
  select due.security_type, due.id, due.tenant_id, due.project_id, due.contract_id,
         due.expires_on::text as expires_on,
         array(select n.warning from expiry_notice n
                where n.tenant_id = due.tenant_id and n.expires_on = due.expires_on
                  and coalesce(n.bond_id, n.policy_id) = due.id) as sent
    from (
      select 'bond' as security_type, id, tenant_id, project_id, contract_id, expires_on
        from bond where status = 'active' and expires_on between $1::date and $2::date
      union all
      select 'insurance_policy', id, tenant_id, project_id, contract_id, expires_on
        from insurance_policy where status = 'active' and expires_on between $1::date and $2::date
    ) due
   where $4::date is null or (due.expires_on, due.id) > ($4::date, $5::uuid)
   order by due.expires_on, due.id
   limit $3`;

export type ListExpiring = (
  today: string,
  until: string,
  limit: number,
  after?: Pick<ExpiringSecurity, 'expires_on' | 'id'>,
) => Promise<readonly ExpiringSecurity[]>;

export interface ExpiryDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listExpiring: ListExpiring;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error' | 'warn'>;
  readonly batch?: number;
}

/**
 * An active party of the contract with a login to act as: row security shows a bond to nobody else,
 * not to a company that is on record only. The parties of a contract are site information that the
 * project's own scope reads.
 */
function actingParty(deps: ExpiryDependencies, security: ExpiringSecurity) {
  const scope = { tenantId: security.tenant_id, projectId: security.project_id };
  return deps.database.withScope(scope, async (tx) => {
    const parties = await contractParties(tx, security.contract_id);
    if (parties.length === 0) return undefined;
    const [active] = await tx
      .select({ participantId: participants.id, organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          inArray(
            participants.id,
            parties.map((party) => party.participantId),
          ),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.id)
      .limit(1);
    return active;
  });
}

/** Writes the warning and its event once; `false` when there was nothing to write. */
async function warn(
  deps: ExpiryDependencies,
  security: ExpiringSecurity,
  warning: string,
): Promise<boolean> {
  const acting = await actingParty(deps, security);
  if (acting === undefined) {
    deps.logger.warn(
      { securityId: security.id, contractId: security.contract_id },
      'No active party of the contract is left to warn of an expiry',
    );
    return false;
  }
  const scope = {
    tenantId: security.tenant_id,
    projectId: security.project_id,
    partyOrgId: acting.organisationId,
    participantId: acting.participantId,
  };
  const type = security.security_type === 'bond' ? BOND : POLICY;
  return deps.database.withScope(scope, async (tx) => {
    // Read without a lock: an acting party off the money side may not lock, and the unique key
    // below is what keeps a warning single.
    const stored = await type.find(tx, security.id);
    if (stored === undefined) {
      deps.logger.warn(
        { securityId: security.id, contractId: security.contract_id },
        'The party acting for the contract cannot see a record that is due a warning',
      );
      return false;
    }
    // Ended or extended since it was listed: the next run judges the new date.
    if (stored.status !== 'active' || stored.expiresOn !== security.expires_on) return false;
    const [notice] = await tx
      .insert(expiryNotice)
      .values({
        tenantId: security.tenant_id,
        projectId: security.project_id,
        contractId: security.contract_id,
        [type.subjectColumn]: security.id,
        warning,
        expiresOn: security.expires_on,
        at: deps.clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: expiryNotice.id });
    if (notice === undefined) return false;
    await deps.outbox.emit(tx, securityExpiryDueV1, {
      aggregateId: notice.id,
      aggregateVersion: 1,
      projectId: security.project_id,
      actor: { type: 'organisation', id: acting.organisationId },
      payload: {
        security_type: security.security_type,
        security_id: security.id,
        contract_id: security.contract_id,
      },
    });
    return true;
  });
}

interface Counts {
  [count: string]: number;
  examined: number;
  sent: number;
  failed: number;
}

/** One record's turn: nothing when no warning is due or it was sent. A failure is logged. */
async function consider(
  deps: ExpiryDependencies,
  security: ExpiringSecurity,
  today: CivilDate,
  counts: Counts,
): Promise<void> {
  const warning = expiryWarning(daysBetween(today, civilDate(security.expires_on)));
  if (warning === null || security.sent.includes(warning)) return;
  counts.examined += 1;
  try {
    if (await warn(deps, security, warning)) counts.sent += 1;
  } catch (error) {
    // One record that cannot be handled must not hold back the others; the next run retries.
    counts.failed += 1;
    deps.logger.error(
      { securityId: security.id, warning, err: error },
      'An expiry warning could not be sent',
    );
  }
}

export function expiryRun(deps: ExpiryDependencies): JobRun {
  return async ({ signal }) => {
    const today = dubaiDateOf(deps.clock.now());
    const until = addDays(today, HORIZON_DAYS);
    const batch = deps.batch ?? BATCH;
    const counts: Counts = { examined: 0, sent: 0, failed: 0 };
    let page: readonly ExpiringSecurity[] = [];
    do {
      page = await deps.listExpiring(today, until, batch, page.at(-1));
      for (const security of page) {
        if (signal.aborted) return counts;
        await consider(deps, security, today, counts);
      }
    } while (page.length === batch);
    return counts;
  };
}

/** The listing as `pm_timer` runs it. */
export const listExpiringAs =
  (pool: Pick<Pool, 'query'>): ListExpiring =>
  async (today, until, limit, after) => {
    const at = [after?.expires_on ?? null, after?.id ?? null];
    const values = [today, until, limit, ...at];
    const { rows } = await pool.query<ExpiringSecurity>(EXPIRING_SECURITIES_SQL, values);
    return rows;
  };

export const securityExpiryJob = defineJob({
  name: 'securities.expiry-warnings',
  module: 'securities',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const listExpiring = listExpiringAs(timers.pool);
    const outbox = new Outbox();
    return { run: expiryRun({ database, listExpiring, outbox, clock: systemClock, logger }) };
  },
});
