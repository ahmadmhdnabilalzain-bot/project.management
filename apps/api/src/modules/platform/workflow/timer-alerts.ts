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
}

export interface AlertLogger {
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export function loggingTimerAlerts(logger: AlertLogger): TimerAlerts {
  return {
    failed: (alert) => {
      logger.warn(
        { ...alert, event: 'workflow.timer_failed' },
        'A workflow timer failed and will be retried.',
      );
    },
    parked: (alert) => {
      logger.error(
        { ...alert, event: 'workflow.timer_parked' },
        'A workflow timer is parked: its SLA action has not happened. See the workflow README.',
      );
    },
  };
}
