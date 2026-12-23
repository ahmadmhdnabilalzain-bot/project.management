/** The timer tick as a recurring job (RULINGS §15, ADR-0014 D4); the work is `timer-sweeper.ts`. */
import { metrics } from '@opentelemetry/api';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../../../platform/calendar/drizzle-calendar-settings.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';
import { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import { createCounter } from '../../../platform/telemetry/metrics/instruments.js';
import { createWorkflowEngine } from './create-engine.js';
import { missingSignatureVerifier } from './missing-ports.js';
import { loggingTimerAlerts } from './timer-alerts.js';
import { DueTimerFinder, TimerSweeper } from './timer-sweeper.js';

/**
 * Most timers one run fires, one after the other. After an outage the overdue ones are worked off
 * at this pace, so they never reach the database all at once.
 */
export const TIMER_BATCH = 100;

export const workflowTimerSweepJob = defineJob({
  name: 'workflow.timer-sweep',
  module: 'workflow',
  everyMs: 60_000,
  timeLimitMs: 300_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const engine = createWorkflowEngine({
      modules: timers.registry,
      resolver: timers.registry,
      calendars: new CalendarService(new DrizzleCalendarSettings()),
      audit: new AuditWriter(),
      // A timer carries no signature and no comment: neither port is ever asked.
      signatures: missingSignatureVerifier,
      moneyGuard: new MoneyGuard({
        warn: (fields: unknown, message?: string) => {
          logger.warn({ ...(fields as Record<string, unknown>) }, message ?? '');
        },
      }),
      logger,
      deemedWithheldBefore: timers.deemedWithheldBefore,
    });
    const meter = metrics.getMeter('pm.workflow');
    const alerts = loggingTimerAlerts(logger, {
      parked: createCounter(meter, 'workflow_timers_parked_total'),
      blocked: createCounter(meter, 'workflow_timers_blocked_total'),
    });
    // One sweeper for the life of the process: it remembers a lost access it could not write down.
    const sweeper = new TimerSweeper(
      new DueTimerFinder(timers.pool, timers.registry.switchedOffRecordTypes()),
      database,
      engine,
      alerts,
    );
    return { run: timerSweepRun(sweeper) };
  },
});

/** One batch. Failures were already alerted by the sweeper, so only their number is returned. */
export function timerSweepRun(sweeper: Pick<TimerSweeper, 'sweep'>, batch = TIMER_BATCH): JobRun {
  return async ({ signal }) => {
    const results = await sweeper.sweep(batch, signal);
    const count = (outcome: string): number =>
      results.filter((result) => 'outcome' in result && result.outcome === outcome).length;
    return {
      examined: results.length,
      fired: count('fired'),
      deemedWithheld: count('deemed_withheld'),
      noAccess: count('no_access'),
      notDue: count('not_due'),
      moduleOff: count('module_off'),
      busy: count('busy'),
      failed: results.filter((result) => 'error' in result).length,
      // A full batch means more may be waiting for the next run.
      more: results.length === batch ? 1 : 0,
    };
  };
}
