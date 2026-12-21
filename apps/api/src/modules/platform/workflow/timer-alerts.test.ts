import { describe, expect, it, vi } from 'vitest';
import { loggingTimerAlerts } from './timer-alerts.js';

const alert = {
  timerId: 't',
  tenantId: 'n',
  projectId: 'p',
  attempts: 8,
  errorCode: 'TypeError',
};

describe('timer alerts', () => {
  it('warns on a failure and raises an error when a timer is parked', () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const parkedTimers = { add: vi.fn() };
    const alerts = loggingTimerAlerts(logger, parkedTimers);

    alerts.failed(alert);
    alerts.parked(alert);

    expect(logger.warn).toHaveBeenCalledWith(
      { ...alert, event: 'workflow.timer_failed' },
      'A workflow timer failed and will be retried.',
    );
    expect(parkedTimers.add).toHaveBeenCalledExactlyOnceWith(1, {});
    expect(logger.error).toHaveBeenCalledWith(
      { ...alert, event: 'workflow.timer_parked' },
      'A workflow timer is parked: its SLA action has not happened. See the workflow README.',
    );
  });
});
