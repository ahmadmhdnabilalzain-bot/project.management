import type pg from 'pg';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { markSystemWriter } from '../../../platform/grants/system-writer.js';
import { recordTimerFailure, retryParkedTimer } from './persistence/timer-attempts.js';
import type { TimerAlerts } from './timer-alerts.js';
import type { TimerOutcome, WorkflowEngineService } from './workflow-engine.service.js';

export interface DueTimer {
  readonly timerId: string;
  /** A timer always belongs to a project. */
  readonly scope: RequestScope & { readonly projectId: string };
}

/**
 * Finds due timers across tenants with the dedicated read-only role `pm_timer` (ADR-0014 D4). The
 * pool must connect as that role: its single policy on `workflow_timer` shows only pending timers
 * whose time has come, and the role holds no privilege on any other table, so a bug in the tick
 * cannot read or change anything else. It only LISTS; every change is made later as `pm_app`
 * under the timer's own scope.
 */
export class DueTimerFinder {
  constructor(private readonly timerPool: pg.Pool) {}

  async findDue(limit: number): Promise<readonly DueTimer[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new RangeError('findDue needs a positive whole limit.');
    }
    const result = await this.timerPool.query<{
      id: string;
      tenant_id: string;
      project_id: string;
      party_org_id: string;
      participant_id: string;
    }>(
      `select id, tenant_id, project_id, party_org_id, participant_id
         from workflow_timer
        where status = 'pending' and fire_at <= now()
          and (next_attempt_at is null or next_attempt_at <= now())
        order by coalesce(next_attempt_at, fire_at), fire_at, id
        limit $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      timerId: row.id,
      scope: {
        tenantId: row.tenant_id,
        projectId: row.project_id,
        partyOrgId: row.party_org_id,
        participantId: row.participant_id,
      },
    }));
  }
}

export interface ScopedRunner {
  withScope<T>(scope: RequestScope, fn: (transaction: TenantTransaction) => Promise<T>): Promise<T>;
}

export interface SweepResult {
  readonly timerId: string;
  readonly outcome: TimerOutcome;
}

export interface FailedSweep {
  readonly timerId: string;
  readonly error: unknown;
}

/** The outcomes that leave a due timer unfired for a reason time alone will not cure. */
const NO_ACCESS = 'NO_ACCESS';
const CODE = /^[A-Z0-9_]{1,64}$/;

/** A short code for the row and the alert. Messages can carry data, so they never leave the result. */
function errorCodeOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'UNKNOWN';
  }
  const coded = [error, error.cause]
    .map((source) => (source as { code?: unknown } | undefined)?.code)
    .find((code): code is string => typeof code === 'string' && CODE.test(code));
  return coded ?? error.name;
}

/**
 * One pass of the tick: list the due timers, then fire each in its own transaction under its own
 * scope, so one bad timer never blocks the rest and a rolled-back timer stays pending. A failure is
 * then counted in a transaction of its own and the timer waits longer before each new try, so failing
 * timers do not hold up others on later passes either; after the limit it is parked as `failed` and
 * alerted. A failure is returned in the result list, never swallowed.
 */
export class TimerSweeper {
  constructor(
    private readonly finder: DueTimerFinder,
    private readonly runner: ScopedRunner,
    private readonly engine: WorkflowEngineService,
    private readonly alerts: TimerAlerts,
  ) {}

  async sweep(limit: number): Promise<readonly (SweepResult | FailedSweep)[]> {
    const due = await this.finder.findDue(limit);
    const results: (SweepResult | FailedSweep)[] = [];
    for (const timer of due) {
      const { timerId, scope } = timer;
      try {
        const outcome = await this.runAsTimer(scope, (tx) => this.engine.fireTimer(tx, timerId));
        if (outcome === 'no_access') {
          await this.defer(timer, NO_ACCESS);
        }
        results.push({ timerId, outcome });
      } catch (error) {
        await this.defer(timer, errorCodeOf(error));
        results.push({ timerId, error });
      }
    }
    return results;
  }

  /** Puts a parked timer back in the queue once its cause is fixed. False when it is not parked. */
  retry(scope: RequestScope, timerId: string): Promise<boolean> {
    return this.runner.withScope(scope, (tx) => retryParkedTimer(tx, timerId));
  }

  /** The tick acts for the system: what falls due happens even when the party was suspended. */
  private runAsTimer<T>(
    scope: RequestScope,
    fn: (transaction: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.runner.withScope(scope, async (tx) => {
      await markSystemWriter(tx, 'workflow_timer');
      return fn(tx);
    });
  }

  private async defer({ timerId, scope }: DueTimer, errorCode: string): Promise<void> {
    const about = { timerId, tenantId: scope.tenantId, projectId: scope.projectId };
    let recorded;
    try {
      recorded = await this.runAsTimer(scope, (tx) => recordTimerFailure(tx, timerId, errorCode));
    } catch (error) {
      // The pass goes on: the timer stays as it was and the alert says nothing was counted.
      this.alerts.failed({ ...about, attempts: null, errorCode: errorCodeOf(error) });
      return;
    }
    if (recorded === null) {
      return;
    }
    const alert = { ...about, attempts: recorded.attempts, errorCode };
    if (recorded.parked) {
      this.alerts.parked(alert);
    } else {
      this.alerts.failed(alert);
    }
  }
}
