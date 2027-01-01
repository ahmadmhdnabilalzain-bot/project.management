/** The lock of daily reports as a recurring job (design 03 section 3.2.2). */
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';
import { type DueReport, dueReports } from './report.engine.repository.js';
import { lockReport } from './report-lock.js';
import { ReportRepository } from './report.repository.js';

/** Most reports one run locks. After an outage the overdue ones are worked off at this pace. */
export const LOCK_BATCH = 50;

/** Most reports one run looks at, in batches: the end of a run that meets nothing but failures. */
const BATCHES_PER_RUN = 10;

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
        (limit, skip) => dueReports(timers.pool, limit, skip),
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

/**
 * Locks up to a batch of due reports, each on its own. One that fails stays due and stays first in
 * the list, so the run reads past it: failures never keep the others from being locked.
 */
export function reportLockRun(
  find: (limit: number, skip: number) => Promise<readonly DueReport[]>,
  lock: (report: DueReport) => Promise<boolean>,
  failed: (report: DueReport, error: unknown) => void,
  batch = LOCK_BATCH,
): JobRun {
  return async ({ signal }) => {
    let examined = 0;
    let locked = 0;
    let failures = 0;
    let page: readonly DueReport[];
    do {
      // A locked report leaves the list, so what was passed over is what to skip.
      page = await find(batch, examined - locked);
      for (const report of page) {
        if (signal.aborted || locked === batch) break;
        examined += 1;
        try {
          if (await lock(report)) locked += 1;
        } catch (error) {
          failures += 1;
          failed(report, error);
        }
      }
    } while (
      !signal.aborted &&
      page.length === batch &&
      locked < batch &&
      examined < batch * BATCHES_PER_RUN
    );
    // A full batch means more may be waiting for the next run.
    return { examined, locked, failed: failures, more: page.length === batch ? 1 : 0 };
  };
}
