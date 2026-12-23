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
  it('raises an error once for a blocked timer and for a withheld deemed outcome', () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const counters = { parked: { add: vi.fn() }, blocked: { add: vi.fn() } };
    const alerts = loggingTimerAlerts(logger, counters);
    const about = { timerId: 't', tenantId: 'n', projectId: 'p' };

    alerts.blocked({ ...about, attempts: 8, errorCode: 'NO_ACCESS' });
    alerts.deemedWithheld({ ...about, reason: 'late' });

    expect(counters.blocked.add).toHaveBeenCalledExactlyOnceWith(1, {});
    expect(counters.parked.add).not.toHaveBeenCalled();
    expect(logger.error.mock.calls.map(([fields]) => (fields as { event: string }).event)).toEqual([
      'workflow.timer_blocked',
      'workflow.deemed_withheld',
    ]);
  });

  it('warns on a failure and raises an error when a timer is parked', () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
    const parkedTimers = { add: vi.fn() };
    const alerts = loggingTimerAlerts(logger, { parked: parkedTimers, blocked: { add: vi.fn() } });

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
