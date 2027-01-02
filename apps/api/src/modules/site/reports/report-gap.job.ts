/** The alert for missing daily reports as a recurring job (design 03 section 3.2.3). */
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../../../platform/calendar/drizzle-calendar-settings.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import { defineJob, type JobRun } from '../../../platform/jobs/define-job.js';
import type { Database } from '../../../platform/database/database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { forEachProject } from '../../../platform/jobs/project-pass.js';
import { SiteSettingsRepository } from '../site-settings.repository.js';
import { raiseGaps } from './report-gap.js';
import { ReportRepository } from './report.repository.js';

export interface GapRunOptions {
  readonly now?: () => Date;
  /** The tenant to look at; the one of the installation unless a test names it. */
  readonly findTenant?: (database: Database) => Promise<string | undefined>;
}

export function reportGapRun(
  database: Database,
  logger: EventLogger,
  { now = () => new Date(), findTenant = tenantOfInstallation }: GapRunOptions = {},
): JobRun {
  const deps = {
    settings: new SiteSettingsRepository(),
    reports: new ReportRepository(),
    outbox: new Outbox(),
  };
  const calendars = new CalendarService(new DrizzleCalendarSettings());

  return async (context) => {
    const counts = { projects: 0, raised: 0, failed: 0 };
    const tenantId = await findTenant(database);
    if (tenantId === undefined) {
      logger.warn({ job: dailyReportGapJob.name }, 'no single tenant: nothing looked at');
      return counts;
    }
    // One failure stays with its project: the rest of the installation goes on.
    counts.projects = await forEachProject(database, tenantId, context, async (projectId) => {
      try {
        counts.raised += await database.withScope({ tenantId, projectId }, async (tx) => {
          const calendar = await calendars.forTenant(tx);
          return raiseGaps(tx, deps, { tenantId, projectId, now: now(), calendar });
        });
      } catch (error) {
        counts.failed += 1;
        logger.warn(
          { projectId, code: 'DSR_GAP_ALERT_FAILED', cause: errorClassName(error) },
          'the missing reports of a project could not be told; tried again at the next run',
        );
      }
      return undefined;
    });
    return counts;
  };
}

export const dailyReportGapJob = defineJob({
  name: 'site.daily-report-gap',
  module: 'site',
  everyMs: 900_000,
  timeLimitMs: 600_000,
  create: ({ database, logger }) => ({ run: reportGapRun(database, logger) }),
});
