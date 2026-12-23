/**
 * How long the first due timer has been waiting (ADR-0018). Read at each export and not by the
 * job, so it keeps growing when the job, its scheduler or Valkey is what stands still.
 */
import { type Meter, metrics } from '@opentelemetry/api';
import { createGauge } from '../../../platform/telemetry/metrics/instruments.js';
import type { AlertLogger } from './timer-alerts.js';
import type { DueTimerFinder } from './timer-sweeper.js';

export function observeOldestDueTimer(
  finder: Pick<DueTimerFinder, 'oldestDueSeconds'>,
  isClosed: () => boolean,
  logger: Pick<AlertLogger, 'warn'>,
  meter: Meter = metrics.getMeter('pm.workflow'),
): void {
  createGauge(meter, 'pm.workflow.timers.oldest_due_seconds', async (result) => {
    if (isClosed()) return;
    try {
      result.observe(await finder.oldestDueSeconds(), {});
    } catch (error) {
      // No value is exported, which the alert treats as a fault too.
      logger.warn(
        { err: error, event: 'workflow.timer_gauge_failed' },
        'The age of the oldest due workflow timer could not be read.',
      );
    }
  });
}
