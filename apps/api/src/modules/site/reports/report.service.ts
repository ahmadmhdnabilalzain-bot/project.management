import type { OpenStep, OpenStepOf } from '../../platform/workflow/index.js';
import type {
  EnsureDsrRequest,
  ListDsrQuery,
  PutDsrWeatherRequest,
  UpdateDsrRequest,
} from '@pm/contracts';
import { isWithinPrefix, type Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, civilDate } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { listScope } from '../../../platform/http/cursor/instant-position.js';
import type { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { PartyShortCodes } from '../../../platform/numbering/index.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { NotReportingOrganisationError, ProjectReadOnlyError } from '../site.errors.js';
import { siteDate } from '../weather/weather-days.js';
import type { WeatherEntryRepository } from '../weather/weather-entry.repository.js';
import { ReportCommandBase, type ReportTarget } from './report.base.js';
import {
  LateReasonRequiredError,
  ReportDuplicateError,
  ReportForbiddenError,
  WeatherMissingError,
} from './report.errors.js';
import {
  type ListedReport,
  REPORT_LIST,
  type ReportFamily,
  type ReportRepository,
} from './report.repository.js';
import { weatherOf } from './report.weather.js';

export interface EnsureReport {
  readonly principal: Principal;
  readonly projectId: string;
  readonly reportDate: string;
  readonly body: EnsureDsrRequest;
}

export interface ReportServiceDependencies {
  readonly cursors: CursorSigner;
  readonly database: Pick<Database, 'withScope'>;
  readonly reports: ReportRepository;
  readonly settings: SiteSettingsRepository;
  readonly entries: WeatherEntryRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly calendar: Pick<CalendarService, 'forTenant'>;
  readonly shortCodes: Pick<PartyShortCodes, 'issue'>;
  readonly openStepOf: OpenStepOf;
  readonly now?: () => Date;
}

/** A place covers another when one is the other or lies below it; the whole site covers all. */
const overlaps = (path: string | null, other: string | null): boolean =>
  path === null || other === null || isWithinPrefix(path, other) || isWithinPrefix(other, path);

/** A place in a reference, from the top down: two zones may each have a level of the same code. */
const inReference = (path: string): string => path.split('/').filter(Boolean).join('-');

export interface ReportPage {
  readonly rows: readonly ListedReport[];
  readonly nextCursor: string | null;
}

/** The daily report's header and weather (design 03 sections 2.4 and 3.2). */
export class ReportService extends ReportCommandBase {
  private readonly now: () => Date;

  constructor(private readonly deps: ReportServiceDependencies) {
    super(deps.database, deps.reports, deps.settings);
    this.now = deps.now ?? (() => new Date());
  }

  list(principal: Principal, projectId: string, query: ListDsrQuery): Promise<ReportPage> {
    const scope = listScope(principal.tenantId, { ...query, projectId, orgId: principal.orgId });
    const after =
      query.cursor === undefined
        ? undefined
        : this.deps.cursors.decode(REPORT_LIST, scope, query.cursor);
    return this.inScope(principal, projectId, async (tx) => {
      await this.participation(tx, principal, projectId);
      const visibility = { orgId: principal.orgId };
      // One more than the page, to know whether another follows.
      const found = await this.reports.list(
        tx,
        projectId,
        visibility,
        { ...query, limit: query.limit + 1 },
        after,
      );
      const page = found.slice(0, query.limit);
      const last = page.at(-1)?.report;
      return {
        // A page may hold fewer than asked: what the caller may not see is left out of it.
        rows: page.filter((row) => this.may(principal, 'dsr:view', projectId, row)),
        nextCursor:
          found.length > query.limit && last !== undefined
            ? this.deps.cursors.encode(REPORT_LIST, scope, {
                date: last.reportDate,
                ref: last.ref,
                id: last.id,
              })
            : null,
      };
    });
  }

  /** The report, and the step of it that waits for the caller. */
  get(target: ReportTarget): Promise<{ family: ReportFamily; openStep: OpenStep | null }> {
    const { principal, projectId } = target;
    return this.inScope(principal, projectId, async (tx) => {
      const found = await this.readable(tx, target);
      const instanceId = found.report.workflowInstanceId;
      return {
        family: await this.reports.family(tx, found),
        openStep:
          instanceId === null
            ? null
            : await this.deps.openStepOf(tx, instanceId, principal.orgId, principal.userId),
      };
    });
  }

  /** The caller's company's report of a day and place, made on the first call. */
  ensure(command: EnsureReport): Promise<{ created: boolean; family: ReportFamily }> {
    const { principal, projectId, reportDate, body } = command;
    const { tenantId, orgId, userId } = principal;
    return this.inScope(principal, projectId, async (tx) => {
      const participation = await this.participation(tx, principal, projectId);
      if (!participation.active) throw new ProjectReadOnlyError();
      const settings = await this.settings.find(tx, projectId);
      const listed = await this.settings.eligibleReporters(
        tx,
        projectId,
        settings.requiredReporterOrgIds,
      );
      const reportsHere =
        listed.length === 0 ? participation.mainContractor : listed.includes(orgId);
      if (!reportsHere) throw new NotReportingOrganisationError();
      const locationId = body.locationId ?? null;
      const place = await this.placeOf(tx, projectId, settings.dsrGranularity, locationId);
      await this.reports.lockDay(tx, projectId, orgId, reportDate);
      const ofDay = await this.reports.ofCompanyDay(tx, projectId, orgId, reportDate);
      const same = ofDay.find((row) => row.report.locationId === locationId);
      if (same !== undefined) {
        if (!this.may(principal, 'dsr:view', projectId, same)) throw new ReportForbiddenError();
        return { created: false, family: await this.reports.family(tx, same) };
      }
      const placement = {
        report: { ownerOrgId: orgId, createdBy: userId },
        locationPath: place?.path ?? null,
        ownSection: true,
      } as ListedReport;
      if (!this.may(principal, 'dsr:create', projectId, placement))
        throw new ReportForbiddenError();
      if (ofDay.some((row) => overlaps(row.locationPath, place?.path ?? null))) {
        throw new ReportDuplicateError();
      }
      const late = await this.isLate(tx, reportDate, settings);
      if (late && !body.lateReason) throw new LateReasonRequiredError();
      const code = (await this.reports.projectCode(tx, projectId)) ?? projectId.slice(0, 8);
      const company = await this.deps.shortCodes.issue(tx, { projectId, organisationId: orgId });
      const placeRef = place === undefined ? undefined : inReference(place.path);
      const ref = ['DSR', code, reportDate.replaceAll('-', ''), company, placeRef]
        .filter(Boolean)
        .join('-');
      const row = { tenantId, projectId, ownerOrgId: orgId, createdBy: userId };
      const report = await this.reports.insertReport(tx, {
        ...row,
        reportDate,
        locationId,
        ref,
        lateEntry: late,
        lateReason: late ? body.lateReason : null,
      });
      await this.reports.insertSection(tx, {
        ...row,
        reportId: report.id,
        isCompilerSection: true,
      });
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: userId,
        action: 'daily_report.create',
        recordType: 'daily_site_report',
        recordId: report.id,
        after: report,
      });
      return { created: true, family: await this.familyOf(tx, projectId, principal, report.id) };
    });
  }

  update(
    target: ReportTarget,
    expectedRowVersion: number,
    patch: UpdateDsrRequest,
  ): Promise<ReportFamily> {
    const { principal, projectId, reportId } = target;
    return this.inScope(principal, projectId, async (tx) => {
      const { report } = await this.writable(tx, target, 'dsr:edit', { compilerOnly: true });
      this.assertVersion(expectedRowVersion, report.rowVersion);
      const siteStatus = patch.siteStatus === undefined ? report.siteStatus : patch.siteStatus;
      const stopReason = patch.stopReason === undefined ? report.stopReason : patch.stopReason;
      if (siteStatus !== null && siteStatus !== 'working' && stopReason === null) {
        throw new RequestValidationError([
          { path: 'body.stopReason', message: 'say why the site did not work fully' },
        ]);
      }
      await this.assertTrades(tx, patch.typedManpower ?? []);
      const updated = await this.reports.updateReport(tx, reportId, {
        ...patch,
        updatedBy: principal.userId,
      });
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: principal.userId,
        action: 'daily_report.update',
        recordType: 'daily_site_report',
        recordId: reportId,
        before: report,
        after: updated,
      });
      return this.familyOf(tx, projectId, principal, reportId);
    });
  }

  putWeather(target: ReportTarget, typed: PutDsrWeatherRequest['typed']): Promise<ReportFamily> {
    const { principal, projectId, reportId } = target;
    return this.inScope(principal, projectId, async (tx) => {
      const { report } = await this.writable(tx, target, 'dsr:edit', { compilerOnly: true });
      const summary = await weatherOf(this.deps, tx, report, principal.userId, typed);
      if (summary === undefined) throw new WeatherMissingError();
      await this.reports.putWeather(tx, summary);
      await this.reports.updateReport(tx, reportId, {
        weatherBasis: summary.basis,
        updatedBy: principal.userId,
      });
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: principal.userId,
        action: 'daily_report.weather',
        recordType: 'daily_site_report',
        recordId: reportId,
        after: summary,
      });
      return this.familyOf(tx, projectId, principal, reportId);
    });
  }

  private async assertTrades(
    tx: TenantTransaction,
    lines: readonly { readonly tradeCode: string }[],
  ): Promise<void> {
    if (lines.length === 0) return;
    const known = await this.reports.tradeCodes(tx);
    if (lines.some((line) => !known.has(line.tradeCode))) {
      throw new RequestValidationError([{ path: 'body.typedManpower', message: 'unknown trade' }]);
    }
  }

  private async placeOf(
    tx: TenantTransaction,
    projectId: string,
    granularity: string,
    locationId: string | null,
  ) {
    if ((granularity === 'location') !== (locationId !== null)) {
      throw new RequestValidationError([
        {
          path: 'body.locationId',
          message:
            granularity === 'location'
              ? 'this project reports by place: name one'
              : 'this project reports for the whole site',
        },
      ]);
    }
    if (locationId === null) return undefined;
    const place = await this.reports.location(tx, projectId, locationId);
    if (place === undefined) {
      throw new RequestValidationError([{ path: 'body.locationId', message: 'unknown place' }]);
    }
    return place;
  }

  private async isLate(
    tx: TenantTransaction,
    reportDate: string,
    { timeZone, backfillWorkingDays }: { timeZone: string; backfillWorkingDays: number },
  ): Promise<boolean> {
    const today = siteDate(this.now(), timeZone);
    if (reportDate > today) {
      throw new RequestValidationError([
        { path: 'params.reportDate', message: 'must not be after today on site' },
      ]);
    }
    const calendar = await this.deps.calendar.forTenant(tx);
    return reportDate < calendar.addWorkingDays(civilDate(today), -backfillWorkingDays);
  }
}
