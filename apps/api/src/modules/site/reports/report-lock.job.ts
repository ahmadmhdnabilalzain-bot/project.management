/** The lock of daily reports as a recurring job (design 03 section 3.2.2). */
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';
import { type DueReport, dueReports } from './report.engine.repository.js';
import { lockReport } from './report-lock.js';
import { ReportRepository } from './report.repository.js';

/** Most reports one run locks. After an outage the overdue ones are worked off at this pace. */
export const LOCK_BATCH = 50;

export const dailyReportLockJob = defineJob({
  name: 'site.daily-report-lock',
  module: 'site',
  everyMs: 300_000,
  timeLimitMs: 240_000,
  usesTimerLogin: true,
  create: ({ database, timers, logger }) => {
    if (timers === undefined || 'unavailable' in timers) {
      return { unavailable: timers?.unavailable ?? 'it was not handed the timer login' };
    }
    const locking = { database, reports: new ReportRepository(), audit: new AuditWriter() };
    return {
      run: reportLockRun(
        (limit) => dueReports(timers.pool, limit),
        (report) => lockReport(locking, report, new Date()),
        (report, error) => {
          logger.error(
            { err: error, projectId: report.projectId, reportId: report.reportId },
            'A daily report could not be locked',
          );
        },
      ),
    };
  },
});

/** One batch, each report on its own: one that fails does not hold back the rest. */
export function reportLockRun(
  find: (limit: number) => Promise<readonly DueReport[]>,
  lock: (report: DueReport) => Promise<boolean>,
  failed: (report: DueReport, error: unknown) => void,
  batch = LOCK_BATCH,
): JobRun {
  return async ({ signal }) => {
    const due = await find(batch);
    let locked = 0;
    let failures = 0;
    for (const report of due) {
      if (signal.aborted) break;
      try {
        if (await lock(report)) locked += 1;
      } catch (error) {
        failures += 1;
        failed(report, error);
      }
    }
    // A full batch means more may be waiting for the next run.
    return { examined: due.length, locked, failed: failures, more: due.length === batch ? 1 : 0 };
  };
}
