/**
 * The alert for a missing report (design 03 section 3.2.3): from the project's alert time on a
 * working day, the company that owes the day's report is told once; the consultant too when the
 * working day before was missed as well.
 */
import { randomUUID } from 'node:crypto';
import { DSR_GAP_AUDIENCES, dsrGapRaisedV1 } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { civilDate } from '../../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../../platform/calendar/working-calendar.js';
import { dsrGaps, projects } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { siteDate } from '../weather/weather-days.js';
import { complianceDay, timeOfDay } from './report.compliance.js';
import { reportingCompanies } from './report.reporting.js';
import { type ReportRepository, sentOf } from './report.repository.js';

export interface GapDependencies {
  readonly settings: SiteSettingsRepository;
  readonly reports: Pick<ReportRepository, 'ofPeriod'>;
  readonly outbox: Pick<Outbox, 'emit'>;
}

export interface GapPass {
  readonly tenantId: string;
  readonly projectId: string;
  readonly now: Date;
  readonly calendar: Pick<WorkingCalendar, 'isWorkingDay' | 'addWorkingDays'>;
}

/** Raises what is newly missing today on one project and returns how many. */
export async function raiseGaps(
  tx: TenantTransaction,
  { settings: repository, reports, outbox }: GapDependencies,
  { tenantId, projectId, now, calendar }: GapPass,
): Promise<number> {
  const [project] = await tx
    .select({ stage: projects.stage })
    .from(projects)
    .where(eq(projects.id, projectId));
  // Reports are written while the site is being built: other stages owe none.
  if (project?.stage !== 'construction') return 0;
  const settings = await repository.find(tx, projectId);
  const { timeZone, overdueAlertTime, submitDueTime } = settings;
  const today = civilDate(siteDate(now, timeZone));
  if (!calendar.isWorkingDay(today) || timeOfDay(now, timeZone) < overdueAlertTime) return 0;
  const before = calendar.addWorkingDays(today, -1);
  const clock = { now, timeZone, submitDueTime };
  let raised = 0;
  for (const organisationId of await reportingCompanies(tx, repository, projectId, settings)) {
    // Read as the company itself: its own drafts and everything sent.
    const rows = await reports.ofPeriod(
      tx,
      projectId,
      organisationId,
      { from: before, to: today },
      [organisationId],
    );
    const days = rows.map(sentOf);
    if (complianceDay(today, days, clock).state !== 'missing') continue;
    const again = complianceDay(before, days, clock).state === 'missing';
    for (const audience of again ? DSR_GAP_AUDIENCES : (['contractor'] as const)) {
      const id = randomUUID();
      const [gap] = await tx
        .insert(dsrGaps)
        .values({ id, tenantId, projectId, organisationId, reportDate: today, audience })
        .onConflictDoNothing()
        .returning({ id: dsrGaps.id });
      if (gap === undefined) continue;
      await outbox.emit(tx, dsrGapRaisedV1, {
        aggregateId: gap.id,
        aggregateVersion: 1,
        projectId,
        actor: { type: 'system' },
        payload: { organisation_id: organisationId, report_date: today, audience },
      });
      raised += 1;
    }
  }
  return raised;
}
