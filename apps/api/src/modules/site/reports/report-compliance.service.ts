import type { DsrComplianceQuery, DsrComplianceResponse } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { CalendarService } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { ReportCommandBase } from './report.base.js';
import { complianceDay, type DayReport, workingDaysOf } from './report.compliance.js';
import { mayOnReport } from './report.access.js';
import type { ListedReport, ReportRepository } from './report.repository.js';

export interface ReportComplianceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly reports: ReportRepository;
  readonly settings: SiteSettingsRepository;
  readonly calendar: Pick<CalendarService, 'forTenant'>;
  readonly now?: () => Date;
}

const dayReport = ({ report }: ListedReport): DayReport => ({
  date: report.reportDate,
  sent: report.submissionNo > 0 && report.status !== 'returned',
  returned: report.status === 'returned',
  lateEntry: report.lateEntry,
});

/** The gap calendar: per company that reports, each working day and whether its report is in. */
export class ReportComplianceService extends ReportCommandBase {
  private readonly now: () => Date;

  constructor(private readonly deps: ReportComplianceDependencies) {
    super(deps.database, deps.reports, deps.settings);
    this.now = deps.now ?? (() => new Date());
  }

  of(
    principal: Principal,
    projectId: string,
    period: DsrComplianceQuery,
  ): Promise<DsrComplianceResponse> {
    return this.inScope(principal, projectId, async (tx) => {
      await this.participation(tx, principal, projectId);
      const settings = await this.settings.find(tx, projectId);
      const listed = await this.settings.eligibleReporters(
        tx,
        projectId,
        settings.requiredReporterOrgIds,
      );
      const reporting =
        listed.length > 0 ? listed : await this.settings.mainContractors(tx, projectId);
      const seen = reporting.filter((orgId) =>
        mayOnReport(principal, 'dsr:view', projectId, { ownerOrgId: orgId }),
      );
      const clock = {
        now: this.now(),
        timeZone: settings.timeZone,
        submitDueTime: settings.submitDueTime,
      };
      const calendar = await this.deps.calendar.forTenant(tx);
      const days = workingDaysOf(calendar, period, clock);
      const rows = await this.reports.ofPeriod(tx, projectId, principal.orgId, period, seen);
      // A seat limited to some places does not pass the route: who gets here reads a company's
      // report wherever it is, so a day without one is a day nobody sent.
      const companies = [...seen].sort().map((organisationId) => {
        const reports = rows
          .filter((row) => row.report.ownerOrgId === organisationId)
          .map(dayReport);
        const calendarDays = days.map((day) => complianceDay(day, reports, clock));
        const missing = calendarDays.filter((day) => day.state === 'missing').length;
        return { organisationId, missing, days: calendarDays };
      });
      return { from: period.from, to: period.to, companies };
    });
  }
}
