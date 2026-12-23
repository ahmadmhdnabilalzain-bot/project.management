import type { DeemedWithheldReason } from './domain/state.js';
import type { TypedCounter } from '../../../platform/telemetry/metrics/instruments.js';

/** How the tick makes a failure visible: an SLA breach or a deemed acceptance is never lost silently. */

export interface TimerAlert {
  readonly timerId: string;
  readonly tenantId: string;
  readonly projectId: string;
  /** Null when even the failure could not be recorded. */
  readonly attempts: number | null;
  readonly errorCode: string;
}

export interface TimerAlerts {
  failed(alert: TimerAlert): void;
  /** The tick has given up: someone must fix the cause and retry. */
  parked(alert: TimerAlert): void;
  /** Raised once: the scope cannot see the instance. It is tried hourly until it can or the step closes. */
  blocked(alert: TimerAlert): void;
  /**
   * A deemed outcome was not granted: it was reached more than a day late, for any reason, its step
   * had been out of sight, or it fell due before a restore. A person has to decide.
   */
  deemedWithheld(
    alert: Pick<TimerAlert, 'timerId' | 'tenantId' | 'projectId'> & {
      readonly reason: DeemedWithheldReason;
    },
  ): void;
}

export interface AlertLogger {
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export function loggingTimerAlerts(
  logger: AlertLogger,
  counters: {
    readonly parked: TypedCounter<'workflow_timers_parked_total'>;
    readonly blocked: TypedCounter<'workflow_timers_blocked_total'>;
  },
): TimerAlerts {
  return {
    failed: (alert) => {
      logger.warn(
        { ...alert, event: 'workflow.timer_failed' },
        'A workflow timer failed and will be retried.',
      );
    },
    parked: (alert) => {
      counters.parked.add(1, {});
      logger.error(
        { ...alert, event: 'workflow.timer_parked' },
        'A workflow timer is parked: its SLA action has not happened. See the workflow README.',
      );
    },
    blocked: (alert) => {
      counters.blocked.add(1, {});
      logger.error(
        { ...alert, event: 'workflow.timer_blocked' },
        'A workflow deadline is not being watched: its scope cannot see the record. See the workflow README.',
      );
    },
    deemedWithheld: (alert) => {
      logger.error(
        { ...alert, event: 'workflow.deemed_withheld' },
        'A deemed outcome was not granted and a person has to decide. See the workflow README.',
      );
    },
  };
}
