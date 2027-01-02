import type { DsrManpowerSource, ModuleSwitches } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { CalendarService } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { InstanceRepository, WorkflowEngineService } from '../../platform/workflow/index.js';
import { hasLines } from './report-section.service.js';
import { readAttendedHeadcount } from '../../roster/index.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import type { WeatherEntryRepository } from '../weather/weather-entry.repository.js';
import { ReportCommandBase, type ReportTarget } from './report.base.js';
import { DSR_RECORD_TYPE, DSR_TEMPLATE_KEY, ensureDsrChain } from './report.chain.js';
import {
  ManpowerMissingError,
  SectionEmptyError,
  SectionOpenError,
  SiteStatusMissingError,
  WeatherMissingError,
} from './report.errors.js';
import type { ReportFamily, ReportRepository, ReportRow } from './report.repository.js';
import { weatherOf } from './report.weather.js';

export interface ReportSubmitDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly reports: ReportRepository;
  readonly settings: SiteSettingsRepository;
  readonly entries: WeatherEntryRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly calendar: Pick<CalendarService, 'forTenant'>;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit'>;
  readonly instances: Pick<InstanceRepository, 'listByRecord'>;
  readonly switches: Pick<ModuleSwitches, 'isEnabled'>;
  readonly now?: () => Date;
}

/**
 * Sends a report for the consultant's look (design 03 section 3.2). Everything it needs is checked
 * and written in one transaction with the start of the approval instance.
 */
export class ReportSubmitService extends ReportCommandBase {
  private readonly now: () => Date;

  constructor(private readonly deps: ReportSubmitDependencies) {
    super(deps.database, deps.reports, deps.settings);
    this.now = deps.now ?? (() => new Date());
  }

  async submit(target: ReportTarget, expectedRowVersion: number): Promise<ReportFamily> {
    const { principal, projectId, reportId } = target;
    const actor = await this.actorOf(principal, projectId);
    // The engine's timers belong to the company's seat, so the scope names it.
    const { tenantId } = principal;
    const { organisationId: partyOrgId, participantId } = actor;
    const scope = { tenantId, projectId, partyOrgId, participantId };
    return this.database.withScope(scope, async (tx) => {
      const found = await this.writable(tx, target, 'dsr:submit', { compilerOnly: true });
      const { report } = found;
      this.assertVersion(expectedRowVersion, report.rowVersion);
      if (report.siteStatus === null) throw new SiteStatusMissingError();
      const basis = await this.weatherBasis(tx, report, principal.userId);
      const family = await this.reports.family(tx, found);
      await this.handOverSections(tx, family, principal);
      const submissionNo = report.submissionNo + 1;
      const at = this.now();
      const manpower = await this.keepManpower(tx, family, submissionNo);
      const calendar = await this.deps.calendar.forTenant(tx);
      const { lockWorkingDays } = await this.settings.find(tx, projectId);
      await this.reports.updateReport(tx, reportId, {
        status: 'submitted',
        weatherBasis: basis,
        submissionNo,
        submittedAt: at,
        submittedBy: principal.userId,
        lockDueAt: calendar.addWorkingDaysToInstant(at, lockWorkingDays),
        ...manpower,
        manpowerCountedAt: at,
        updatedBy: principal.userId,
      });
      const instanceId = await this.startRound(tx, actor, report, {
        reportId,
        reportingOrgId: report.ownerOrgId,
        siteStatus: report.siteStatus,
        weatherBasis: basis,
        submitterCanReview: this.may(principal, 'dsr:review', projectId, found),
      });
      await this.reports.updateReport(tx, reportId, { workflowInstanceId: instanceId });
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: principal.userId,
        action: 'daily_report.submit',
        recordType: DSR_RECORD_TYPE,
        recordId: reportId,
      });
      return this.familyOf(tx, projectId, principal, reportId);
    });
  }

  /** The weather recorded for the report, else what the day's records say (R-2). */
  private async weatherBasis(
    tx: TenantTransaction,
    report: ReportRow,
    userId: string,
  ): Promise<string> {
    if (report.weatherBasis !== null) return report.weatherBasis;
    const summary = await weatherOf(this.deps, tx, report, userId, undefined);
    if (summary === undefined) throw new WeatherMissingError();
    await this.reports.putWeather(tx, summary);
    return summary.basis;
  }

  /** The compiler's own section goes with the report; every other one must have been handed over. */
  private async handOverSections(
    tx: TenantTransaction,
    family: ReportFamily,
    { userId }: Principal,
  ): Promise<void> {
    for (const section of family.sections) {
      if (section.status === 'submitted' || section.status === 'not_reporting') continue;
      if (!section.isCompilerSection) throw new SectionOpenError();
      if (!section.noActivity && !hasLines(family, section.id)) {
        throw new SectionEmptyError();
      }
      await this.reports.updateSection(tx, section.id, {
        status: 'submitted',
        submittedAt: this.now(),
        submittedBy: userId,
        updatedBy: userId,
      });
    }
  }

  /**
   * The manpower of the report's day, whenever it is sent: counted from the roster and that day's
   * gate events, else the typed numbers. Never a silent zero: with neither it is not sent, unless
   * the company says there was no activity.
   */
  private async keepManpower(
    tx: TenantTransaction,
    { report, sections }: ReportFamily,
    submissionNo: number,
  ): Promise<{ manpowerSource: DsrManpowerSource; manpowerIncomplete: boolean }> {
    const { tenantId, projectId, id: reportId, reportDate, ownerOrgId } = report;
    const row = { tenantId, projectId, reportId, submissionNo };
    const counted = this.deps.switches.isEnabled('attendance')
      ? await readAttendedHeadcount(tx, reportDate)
      : undefined;
    if (counted?.attended !== true) {
      const idle = sections.some((section) => section.isCompilerSection && section.noActivity);
      if (report.typedManpower.length === 0 && !idle) throw new ManpowerMissingError();
      await this.reports.insertManpower(
        tx,
        report.typedManpower.map((line) => ({ ...row, organisationId: ownerOrgId, ...line })),
      );
      return { manpowerSource: 'typed', manpowerIncomplete: false };
    }
    const companies = counted.companies.flatMap((company) =>
      company.trades.map((trade) => ({
        ...row,
        organisationId: company.organisationId,
        tradeCode: trade.tradeCode,
        headcount: trade.deployed,
      })),
    );
    const others =
      counted.others === null
        ? []
        : [{ ...row, organisationId: null, tradeCode: null, headcount: counted.others.deployed }];
    await this.reports.insertManpower(tx, [...companies, ...others]);
    return { manpowerSource: 'attendance', manpowerIncomplete: counted.incomplete };
  }

  /** The first sending starts an instance; after a return the same one opens its next round. */
  private async startRound(
    tx: TenantTransaction,
    actor: ActorContext,
    report: ReportRow,
    factsPublic: Record<string, string | boolean>,
  ): Promise<string> {
    const { engine, instances } = this.deps;
    await ensureDsrChain(tx, report.tenantId);
    const chain = await instances.listByRecord(tx, DSR_RECORD_TYPE, report.id);
    const followed = new Set(chain.map((link) => link.previousInstanceId));
    const previous = chain.find((link) => !followed.has(link.id));
    const round = { actor, factsPublic };
    if (previous?.status === 'awaiting_resubmission') {
      await engine.resubmit(tx, { ...round, instanceId: previous.id });
      return previous.id;
    }
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: DSR_RECORD_TYPE, id: report.id },
      templateKey: DSR_TEMPLATE_KEY,
      submitter: { userId: actor.userId, organisationId: report.ownerOrgId },
      ...(previous === undefined ? {} : { previousInstanceId: previous.id }),
    });
    return snapshot.state.id;
  }

  /** The seat the caller acts through; a company with no part gets the answer of no project. */
  private actorOf(principal: Principal, projectId: string): Promise<ActorContext> {
    const { userId, orgId } = principal;
    return this.inScope(principal, projectId, async (tx) => {
      await this.participation(tx, principal, projectId);
      const participantId = await this.reports.participantId(tx, projectId, orgId);
      return { userId, organisationId: orgId, participantId };
    });
  }
}
