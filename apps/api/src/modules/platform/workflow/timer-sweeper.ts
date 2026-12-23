import { WORKFLOW_HOOK_FAILED, WorkflowHookError } from './hook-error.js';
import type pg from 'pg';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ModuleDisabledError } from '../../../platform/modules/module-disabled.error.js';
import { markSystemWriter } from '../../../platform/grants/system-writer.js';
import { DUE_TIMERS_SQL } from './persistence/due-timers.js';
import {
  MAX_TIMER_ATTEMPTS,
  recordTimerFailure,
  retryParkedTimer,
} from './persistence/timer-attempts.js';
import { TIMER_ERROR_CODES, type TimerErrorCode } from './persistence/timer-error-codes.js';
import type { DeemedWithheldReason } from './domain/state.js';
import type { TimerAlerts } from './timer-alerts.js';
import type { TimerOutcome, WorkflowEngineService } from './workflow-engine.service.js';

export interface DueTimer {
  readonly timerId: string;
  /** A timer always belongs to a project. */
  readonly scope: RequestScope & { readonly projectId: string };
  /** An earlier try was refused because the scope could not see the instance. */
  readonly accessLost: boolean;
}

/** A timer as the queue lists it. */
export interface ListedTimer extends DueTimer {
  /** Since it came due, or since its retry came due, by the database clock. */
  readonly overdueSeconds: number;
}

/**
 * Finds due timers across tenants with the dedicated read-only role `pm_timer` (ADR-0014 D4). The
 * pool must connect as that role: it sees only pending timers whose time has come and the retry
 * bookkeeping, and holds no privilege on any other table, so a bug in the tick cannot read or
 * change anything else. It only LISTS; every change is made later as `pm_app` under the timer's
 * own scope. Two ticks may list the same timer: the engine's record lock lets one of them fire it.
 */
export class DueTimerFinder {
  constructor(
    private readonly timerPool: pg.Pool,
    /** The record types of switched-off modules: their timers wait until the module is on. */
    private readonly offRecordTypes: readonly string[] = [],
  ) {}

  async findDue(limit: number): Promise<readonly ListedTimer[]> {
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
      overdue_seconds: number;
    }>(DUE_TIMERS_SQL, [limit, this.offRecordTypes]);
    return result.rows.map((row) => ({
      timerId: row.id,
      scope: {
        tenantId: row.tenant_id,
        projectId: row.project_id,
        partyOrgId: row.party_org_id,
        participantId: row.participant_id,
      },
      accessLost: row.access_lost,
      overdueSeconds: row.overdue_seconds,
    }));
  }

  /**
   * How long the first timer of the queue has been waiting for the job; 0 when none is due. A
   * parked or backing-off timer is not waiting, and neither is one of a switched-off module.
   */
  async oldestDueSeconds(): Promise<number> {
    const [first] = await this.findDue(1);
    return first?.overdueSeconds ?? 0;
  }

  /** What the database counted for a timer. Only `pm_timer` can read it. */
  async attemptState({ timerId, scope }: DueTimer): Promise<AttemptState> {
    const result = await this.timerPool.query<AttemptState>(
      `select attempts, error_attempts as "errorAttempts", parked_at is not null as parked,
              access_lost_at is not null as "accessLost",
              limit_crossed_by::text as "limitCrossedBy"
         from workflow_timer_attempt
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
  /** Every counted try, whatever its cause. */
  readonly attempts: number;
  /** The tries that failed for another cause than lost access. Only these park a timer. */
  readonly errorAttempts: number;
  readonly parked: boolean;
  /** A try of this timer was once refused for lost access. */
  readonly accessLost: boolean;
  /** The transaction whose try reached a limit, or null. */
  readonly limitCrossedBy: string | null;
}

/** A failure that was counted: what the bookkeeping held before, and the counting transaction. */
interface Counted {
  readonly before: AttemptState;
  readonly transactionId: string;
}

/** The tries of one cause: lost access, or anything else. */
const triesOf = (state: AttemptState, lostAccess: boolean): number =>
  lostAccess ? state.attempts - state.errorAttempts : state.errorAttempts;

export interface ScopedRunner {
  withScope<T>(scope: RequestScope, fn: (transaction: TenantTransaction) => Promise<T>): Promise<T>;
}

export interface SweepResult {
  readonly timerId: string;
  /** `module_off`: a module the step needs is switched off. The timer waits, without a try. */
  readonly outcome: TimerOutcome | 'module_off';
}

export interface FailedSweep {
  readonly timerId: string;
  readonly error: unknown;
}

const NO_ACCESS = 'NO_ACCESS';
const MODULE_DISABLED: TimerErrorCode = 'MODULE_DISABLED';
const SETTLING_OUTCOMES: ReadonlySet<TimerOutcome> = new Set([
  'fired',
  'deemed_withheld',
  'not_pending',
]);
const CODE = /^[A-Z0-9_]{1,64}$/;
/** The standard classes start with a digit; PL/pgSQL, internal and wrapper errors do not. */
const SQLSTATE = /^(?:[0-9][0-9A-Z]|F0|HV|P0|XX)[0-9A-Z]{3}$/;

/** Refused because the record's module, or one its hook needs, is switched off: not a failure. */
const isModuleOff = (error: unknown): boolean =>
  error instanceof ModuleDisabledError ||
  (error instanceof Error && error.cause instanceof ModuleDisabledError);

/** A short code for the alert. Messages can carry data, so they never leave the result. */
function errorCodeOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'UNKNOWN';
  }
  // A module's refusal inside a hook carries its own code; the alert must say it was the hook.
  if (error instanceof WorkflowHookError) {
    return WORKFLOW_HOOK_FAILED;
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
  /**
   * Refusals for lost access that could not be written down. A deemed outcome is contractual, so
   * the next try is told of the loss from here and withholds it. Held in memory: a restart while
   * the database still refuses the write loses it.
   */
  private readonly unrecordedLosses = new Set<string>();

  constructor(
    private readonly finder: DueTimerFinder,
    private readonly runner: ScopedRunner,
    private readonly engine: WorkflowEngineService,
    private readonly alerts: TimerAlerts,
  ) {}

  /** An aborted `signal` ends the pass between two timers; the rest stay due. */
  async sweep(
    limit: number,
    signal?: AbortSignal,
  ): Promise<readonly (SweepResult | FailedSweep)[]> {
    const due = await this.finder.findDue(limit);
    const results: (SweepResult | FailedSweep)[] = [];
    for (const timer of due) {
      if (signal?.aborted === true) {
        break;
      }
      results.push(await this.fire(timer));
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

  private async fire(timer: DueTimer): Promise<SweepResult | FailedSweep> {
    const { timerId, scope } = timer;
    const accessLost = timer.accessLost || this.unrecordedLosses.has(timerId);
    const refusal = { seen: false };
    let reason: DeemedWithheldReason = 'late';
    try {
      const { outcome, counted } = await this.runAsTimer(scope, async (tx) => {
        const outcome = await this.engine.fireTimer(tx, timerId, {
          accessLost,
          onWithheld: (why) => {
            reason = why;
          },
          // Another tick may have recorded a loss since this one listed the timer.
          recheck: async () => (await this.finder.attemptState(timer)).accessLost,
        });
        if (outcome !== 'no_access') {
          return { outcome, counted: null };
        }
        refusal.seen = true;
        // The refusal and the record of it commit together or not at all.
        return { outcome, counted: await this.count(tx, timer, NO_ACCESS) };
      });
      this.settleLoss(timerId, outcome, counted !== null);
      if (counted !== null) {
        await this.report(timer, NO_ACCESS, counted);
      }
      if (outcome === 'deemed_withheld') {
        const { tenantId, projectId } = scope;
        this.alerts.deemedWithheld({ timerId, tenantId, projectId, reason });
      }
      return { timerId, outcome };
    } catch (error) {
      if (isModuleOff(error)) {
        // It steps back without a try, or a hundred of these would fill every batch.
        await this.defer(timer, MODULE_DISABLED);
        return { timerId, outcome: 'module_off' };
      }
      if (refusal.seen) {
        this.unrecordedLosses.add(timerId);
      }
      await this.defer(timer, refusal.seen ? NO_ACCESS : errorCodeOf(error));
      return { timerId, error };
    }
  }

  /**
   * Forgets a remembered loss only once it cannot matter any more: it is written down, or the
   * timer is finished. A busy or early try leaves it for the next one.
   */
  private settleLoss(timerId: string, outcome: TimerOutcome, recorded: boolean): void {
    if (recorded || SETTLING_OUTCOMES.has(outcome)) {
      this.unrecordedLosses.delete(timerId);
    } else if (outcome === 'no_access') {
      this.unrecordedLosses.add(timerId);
    }
  }

  private async count(
    tx: TenantTransaction,
    timer: DueTimer,
    errorCode: string,
  ): Promise<Counted | null> {
    // Read first: the application may not read the count in the transaction that adds to it.
    const before = await this.finder.attemptState(timer);
    const transactionId = await recordTimerFailure(tx, timer.timerId, storedCodeOf(errorCode));
    return transactionId === null ? null : { before, transactionId };
  }

  /** Counts a failure whose own transaction rolled back, in a transaction of its own. */
  private async defer(timer: DueTimer, errorCode: string): Promise<void> {
    const { timerId, scope } = timer;
    let counted;
    try {
      counted = await this.runAsTimer(scope, (tx) => this.count(tx, timer, errorCode));
    } catch (error) {
      // Nothing was counted. The pass goes on, and the alert says that the count is not known.
      const { tenantId, projectId } = scope;
      const code = errorCodeOf(error);
      this.alerts.failed({ timerId, tenantId, projectId, attempts: null, errorCode: code });
      return;
    }
    if (counted !== null) {
      if (errorCode === NO_ACCESS) {
        this.unrecordedLosses.delete(timerId);
      }
      await this.report(timer, errorCode, counted);
    }
  }

  /** Raises the alert of a counted failure. A limit is announced by the try that reached it. */
  private async report(timer: DueTimer, errorCode: string, counted: Counted): Promise<void> {
    const { timerId, scope } = timer;
    const lostAccess = errorCode === NO_ACCESS;
    let attempts;
    let parked;
    let crossed;
    try {
      const state = await this.finder.attemptState(timer);
      attempts = triesOf(state, lostAccess);
      parked = state.parked;
      crossed = state.limitCrossedBy === counted.transactionId;
    } catch {
      // The count is stored, so the alert must still go out, one raised only once above all.
      // What the count now is follows from what it was.
      attempts = triesOf(counted.before, lostAccess) + 1;
      parked = !lostAccess && attempts >= MAX_TIMER_ATTEMPTS;
      crossed = parked || (lostAccess && attempts === MAX_TIMER_ATTEMPTS);
    }
    const { tenantId, projectId } = scope;
    const alert = { timerId, tenantId, projectId, attempts, errorCode };
    if (crossed) {
      if (lostAccess) {
        this.alerts.blocked(alert);
      } else {
        this.alerts.parked(alert);
      }
    } else if (!parked && !(lostAccess && attempts >= MAX_TIMER_ATTEMPTS)) {
      this.alerts.failed(alert);
    }
  }
}
