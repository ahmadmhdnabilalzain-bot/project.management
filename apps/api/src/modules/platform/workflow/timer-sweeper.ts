import type pg from 'pg';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DUE_TIMERS_SQL } from './persistence/due-timers.js';
import {
  MAX_TIMER_ATTEMPTS,
  recordTimerFailure,
  retryParkedTimer,
} from './persistence/timer-attempts.js';
import { TIMER_ERROR_CODES, type TimerErrorCode } from './persistence/timer-error-codes.js';
import type { TimerAlerts } from './timer-alerts.js';
import type { TimerOutcome, WorkflowEngineService } from './workflow-engine.service.js';

export interface DueTimer {
  readonly timerId: string;
  /** A timer always belongs to a project. */
  readonly scope: RequestScope & { readonly projectId: string };
  /** An earlier try was refused because the scope could not see the instance. */
  readonly accessLost: boolean;
}

/**
 * Finds due timers across tenants with the dedicated read-only role `pm_timer` (ADR-0014 D4). The
 * pool must connect as that role: it sees only pending timers whose time has come and the retry
 * bookkeeping, and holds no privilege on any other table, so a bug in the tick cannot read or
 * change anything else. It only LISTS; every change is made later as `pm_app` under the timer's
 * own scope. Two ticks may list the same timer: the engine's record lock lets one of them fire it.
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
      access_lost: boolean;
    }>(DUE_TIMERS_SQL, [limit]);
    return result.rows.map((row) => ({
      timerId: row.id,
      scope: {
        tenantId: row.tenant_id,
        projectId: row.project_id,
        partyOrgId: row.party_org_id,
        participantId: row.participant_id,
      },
      accessLost: row.access_lost,
    }));
  }

  /** What the database counted for a timer. Only `pm_timer` can read it. */
  async attemptState({ timerId, scope }: DueTimer): Promise<AttemptState> {
    const result = await this.timerPool.query<AttemptState>(
      `select attempts, parked_at is not null as parked from workflow_timer_attempt
        where tenant_id = $1 and participant_id = $2 and timer_id = $3`,
      [scope.tenantId, scope.participantId, timerId],
    );
    const [state] = result.rows;
    if (state === undefined) {
      throw new Error('A counted timer has no bookkeeping row.');
    }
    return state;
  }
}

export interface AttemptState {
  readonly attempts: number;
  readonly parked: boolean;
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

const NO_ACCESS = 'NO_ACCESS';
const CODE = /^[A-Z0-9_]{1,64}$/;
/** The standard classes start with a digit; PL/pgSQL, internal and wrapper errors do not. */
const SQLSTATE = /^(?:[0-9][0-9A-Z]|F0|HV|P0|XX)[0-9A-Z]{3}$/;

/** A short code for the alert. Messages can carry data, so they never leave the result. */
function errorCodeOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'UNKNOWN';
  }
  const coded = [error, error.cause]
    .map((source) => (source as { code?: unknown } | undefined)?.code)
    .find((code): code is string => typeof code === 'string' && CODE.test(code));
  return coded ?? error.name;
}

/** The alert's code, narrowed to the closed list the timer's row may hold. */
function storedCodeOf(code: string): TimerErrorCode {
  if (SQLSTATE.test(code)) {
    return 'DATABASE_ERROR';
  }
  return TIMER_ERROR_CODES.find((known) => known === code) ?? 'UNEXPECTED';
}

/**
 * One pass of the tick: list the due timers, then fire each in its own transaction under its own
 * scope, so one bad timer never blocks the rest and a rolled-back timer stays pending. A failure is
 * then counted in a transaction of its own and the timer waits longer before each new try, so failing
 * timers do not hold up others on later passes either; after the limit it is parked and alerted,
 * or, when its scope cannot see the instance, alerted once and tried hourly. A failure is returned in the result list, never swallowed.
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
        const outcome = await this.runner.withScope(scope, (tx) =>
          this.engine.fireTimer(tx, timerId, { accessLost: timer.accessLost }),
        );
        if (outcome === 'no_access') {
          await this.defer(timer, NO_ACCESS);
        }
        if (outcome === 'deemed_withheld') {
          this.alerts.deemedWithheld({
            timerId,
            tenantId: scope.tenantId,
            projectId: scope.projectId,
          });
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

  private async defer(timer: DueTimer, errorCode: string): Promise<void> {
    const { timerId, scope } = timer;
    const about = { timerId, tenantId: scope.tenantId, projectId: scope.projectId };
    let before;
    let state;
    try {
      // Read first: the application may not read the count in the transaction that adds to it.
      before = await this.finder.attemptState(timer);
      const counted = await this.runner.withScope(scope, (tx) =>
        recordTimerFailure(tx, timerId, storedCodeOf(errorCode)),
      );
      if (!counted) {
        return;
      }
    } catch (error) {
      // Nothing was counted. The pass goes on, and the alert says that the count is not known.
      this.alerts.failed({ ...about, attempts: null, errorCode: errorCodeOf(error) });
      return;
    }
    try {
      state = await this.finder.attemptState(timer);
    } catch {
      // The count is stored, so the alert must still go out, a parked one above all: it is raised
      // once. What the count now is follows from what it was.
      const attempts = before.attempts + 1;
      state = { attempts, parked: attempts >= MAX_TIMER_ATTEMPTS };
    }
    const alert = { ...about, attempts: state.attempts, errorCode };
    if (state.parked) {
      this.alerts.parked(alert);
    } else if (errorCode !== NO_ACCESS || state.attempts < MAX_TIMER_ATTEMPTS) {
      this.alerts.failed(alert);
    } else if (state.attempts === MAX_TIMER_ATTEMPTS) {
      this.alerts.blocked(alert);
    }
  }
}
