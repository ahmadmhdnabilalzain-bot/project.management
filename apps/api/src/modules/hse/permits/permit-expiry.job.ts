/**
 * Moves every permit whose end has passed to `expired` (R-26). The commands and the reads already
 * treat such a permit as expired, so the sweep only writes it down and closes its approval. As
 * `pm_timer` it lists ids and ends, then acts inside each permit's own scope.
 */
import type { Pool } from 'pg';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../../../platform/calendar/drizzle-calendar-settings.js';
import type { Database } from '../../../platform/database/database.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';
import { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import { createWorkflowEngine } from '../../platform/workflow/create-engine.js';
import { missingSignatureVerifier } from '../../platform/workflow/missing-ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { isOver } from './domain/lifecycle.js';
import { PermitRepository } from './permit.repository.js';
import { PermitTransitions } from './permit.transitions.js';
import type { PtwStatus } from '@pm/contracts';

/** Most permits one page holds; the run goes on until a page is short. */
const BATCH = 200;

export interface EndedPermit {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly owner_org_id: string;
  /** The text of the timestamp, to page by without losing microseconds. */
  readonly valid_to: string;
}

/** $1 now, $2 the batch, $3 and $4 the last one looked at. */
export const ENDED_PERMITS_SQL = `
  select id, tenant_id, project_id, owner_org_id, valid_to::text as valid_to
    from ptw_permits
   where status not in ('expired', 'closed') and valid_to <= $1::timestamptz
     and ($3::timestamptz is null or (valid_to, id) > ($3::timestamptz, $4::uuid))
   order by ptw_permits.valid_to, id
   limit $2`;

/** Where a pass stands: the last permit looked at. */
export type Cursor = Pick<EndedPermit, 'valid_to' | 'id'>;

const writeCursor = (at: Cursor | undefined): string | undefined => at && `${at.valid_to}|${at.id}`;

function readCursor(kept: string | undefined): Cursor | undefined {
  const [valid_to, id] = kept?.split('|') ?? [];
  return valid_to && id ? { valid_to, id } : undefined;
}

export type ListEnded = (
  now: Date,
  limit: number,
  after?: Cursor,
) => Promise<readonly EndedPermit[]>;

export const listEndedAs =
  (pool: Pick<Pool, 'query'>): ListEnded =>
  async (now, limit, after) => {
    const at = [after?.valid_to ?? null, after?.id ?? null];
    const { rows } = await pool.query<EndedPermit>(ENDED_PERMITS_SQL, [now, limit, ...at]);
    return rows;
  };

export interface ExpiryDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly listEnded: ListEnded;
  readonly repository: PermitRepository;
  readonly transitions: PermitTransitions;
  readonly engine: Pick<WorkflowEngineService, 'get' | 'systemWithdraw'>;
  readonly clock: Clock;
  readonly logger: Pick<EventLogger, 'error'>;
  readonly batch?: number;
}

/** `false` when somebody else ended it first. */
async function expire(deps: ExpiryDependencies, ended: EndedPermit): Promise<boolean> {
  const scope = {
    tenantId: ended.tenant_id,
    projectId: ended.project_id,
    partyOrgId: ended.owner_org_id,
  };
  return deps.database.withScope(scope, async (tx) => {
    const permit = await deps.repository.find(tx, ended.id, { lock: true });
    const now = deps.clock.now();
    if (permit === null || isOver(permit.status as PtwStatus) || permit.validTo > now) return false;
    await deps.transitions.move(tx, permit, {
      to: 'expired',
      cause: { kind: 'expiry' },
      at: now,
      action: 'ptw.expired',
    });
    if (permit.workflowInstanceId !== null) {
      const { state } = await deps.engine.get(tx, permit.workflowInstanceId);
      if (state.status !== 'closed') {
        await deps.engine.systemWithdraw(tx, {
          instanceId: permit.workflowInstanceId,
          reasonCode: 'voided',
        });
      }
    }
    return true;
  });
}

/** One permit that cannot be handled must not hold back the others; the next run retries. */
async function attempt(
  deps: ExpiryDependencies,
  ended: EndedPermit,
): Promise<'expired' | 'failed' | 'unchanged'> {
  try {
    return (await expire(deps, ended)) ? 'expired' : 'unchanged';
  } catch (error) {
    deps.logger.error({ permitId: ended.id, err: error }, 'A permit could not be expired');
    return 'failed';
  }
}

export function expiryRun(deps: ExpiryDependencies): JobRun {
  return async ({ signal, state }) => {
    const batch = deps.batch ?? BATCH;
    const counts = { examined: 0, expired: 0, failed: 0 };
    const now = deps.clock.now();
    let page: readonly EndedPermit[] = [];
    // A run that was cut off goes on where it stopped, so a slow start cannot hide the rest.
    let after = readCursor(await state.read());
    // Page by page to the end, so that no permit waits for those before it.
    do {
      page = await deps.listEnded(now, batch, after);
      for (const ended of page) {
        if (signal.aborted) {
          await state.write(writeCursor(after));
          return counts;
        }
        after = ended;
        counts.examined += 1;
        const outcome = await attempt(deps, ended);
        if (outcome !== 'unchanged') counts[outcome] += 1;
      }
    } while (page.length === batch);
    // The pass is complete: the next one starts at the oldest, with those that failed.
    await state.write(undefined);
    return counts;
  };
}

export const permitExpiryJob = defineJob({
  name: 'hse.permit-expiry',
  module: 'hse',
  everyMs: 60_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const repository = new PermitRepository();
    const audit = new AuditWriter();
    const engine = createWorkflowEngine({
      modules: timers.registry,
      resolver: timers.registry,
      calendars: new CalendarService(new DrizzleCalendarSettings()),
      audit,
      // A withdrawal carries no signature and no comment: neither port is ever asked.
      signatures: missingSignatureVerifier,
      moneyGuard: new MoneyGuard({
        warn: (fields: unknown, message?: string) => {
          logger.warn({ ...(fields as Record<string, unknown>) }, message ?? '');
        },
      }),
      logger,
      deemedWithheldBefore: timers.deemedWithheldBefore,
    });
    const transitions = new PermitTransitions({ repository, audit, outbox: new Outbox() });
    const listEnded = listEndedAs(timers.pool);
    return {
      run: expiryRun({
        database,
        listEnded,
        repository,
        transitions,
        engine,
        clock: systemClock,
        logger,
      }),
    };
  },
});
