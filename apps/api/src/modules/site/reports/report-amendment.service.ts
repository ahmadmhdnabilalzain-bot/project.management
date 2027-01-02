import type { AmendDsrRequest } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { ProjectReadOnlyError } from '../site.errors.js';
import { amendmentChanges } from './report-amendment.changes.js';
import { mayOnLine } from './report.access.js';
import { ReportCommandBase, type ReportTarget } from './report.base.js';
import {
  ReportForbiddenError,
  ReportNotEditableError,
  ReportNotFoundError,
  ReportNotLockedError,
} from './report.errors.js';
import type { ListedReport, ReportFamily, ReportRepository } from './report.repository.js';

/** The one way a locked report is corrected (design 03 section 3.2.2, R-4). */
export class ReportAmendmentService extends ReportCommandBase {
  constructor(
    database: Pick<Database, 'withScope'>,
    reports: ReportRepository,
    settings: SiteSettingsRepository,
    private readonly audit: AuditWriter,
  ) {
    super(database, reports, settings);
  }

  amend(target: ReportTarget, body: AmendDsrRequest): Promise<ReportFamily> {
    const { principal, projectId, reportId } = target;
    return this.inScope(principal, projectId, async (tx) => {
      // The row lock makes the amendments of one report take their numbers in turn.
      const found = await this.readable(tx, target, { lock: true });
      if (!found.active) throw new ProjectReadOnlyError();
      const family = await this.reports.family(tx, found);
      const section = family.sections.find((one) => one.id === body.sectionId);
      if (section === undefined) throw new ReportNotFoundError();
      if (
        section.ownerOrgId !== principal.orgId ||
        (body.header !== undefined && !section.isCompilerSection) ||
        !this.mayAmend(principal, projectId, found, body)
      ) {
        throw new ReportForbiddenError();
      }
      if (found.report.status !== 'locked') throw new ReportNotLockedError();
      // The report went without this section, so there is nothing of it to correct.
      if (section.status === 'not_reporting') throw new ReportNotEditableError();
      const changes = amendmentChanges(family, section, body);
      await this.assertMayCorrect(tx, principal, found, family, changes);
      await this.reports.insertAmendment(tx, {
        tenantId: found.report.tenantId,
        projectId,
        reportId,
        sectionId: section.id,
        ownerOrgId: principal.orgId,
        number: family.amendments.length + 1,
        reason: body.reason,
        lang: body.lang,
        changes,
        createdBy: principal.userId,
      });
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: principal.userId,
        action: 'daily_report.amend',
        recordType: 'daily_site_report',
        recordId: reportId,
      });
      return this.familyOf(tx, projectId, principal, reportId);
    });
  }

  /**
   * The header is the report's own, so a role limited to its own records must have opened the
   * report. The rest of a section is judged line by line, by who wrote each one.
   */
  private mayAmend(
    principal: Principal,
    projectId: string,
    found: ListedReport,
    body: AmendDsrRequest,
  ): boolean {
    return body.header === undefined
      ? this.mayOnSection(principal, 'dsr:edit', projectId, found, principal.orgId)
      : this.may(principal, 'dsr:edit', projectId, found, principal.orgId);
  }

  /** A line is corrected by a person who could change it: by discipline, place and authorship. */
  private async assertMayCorrect(
    tx: TenantTransaction,
    principal: Principal,
    found: ListedReport,
    family: ReportFamily,
    changes: ReturnType<typeof amendmentChanges>,
  ): Promise<void> {
    const { projectId } = found.report;
    const equipment = new Set(
      changes.filter((one) => one.target === 'equipment_line').map((one) => one.id),
    );
    const own = family.equipmentLines.filter((one) => equipment.has(one.id));
    if (own.some((line) => !this.mayOnEntry(principal, projectId, found, line))) {
      throw new ReportForbiddenError();
    }
    await this.assertMayCorrectPlaced(tx, principal, found, family, changes);
    const corrected = new Set(
      changes.filter((one) => one.target === 'work_line').map((one) => one.id),
    );
    const lines = family.workLines.filter((one) => corrected.has(one.id));
    const paths = await this.reports.locationPaths(
      tx,
      projectId,
      lines.map((one) => one.locationId),
    );
    for (const line of lines) {
      const locationPath = paths.get(line.locationId);
      const allowed =
        locationPath !== undefined &&
        mayOnLine(principal, projectId, {
          ownerOrgId: principal.orgId,
          locationPath,
          disciplineCode: line.disciplineCode,
          createdBy: line.createdBy,
        });
      if (!allowed) throw new ReportForbiddenError();
    }
  }

  /** A hindrance or a note may name a place of its own, which counts for who corrects it. A visit
   * or a link to a blocker names none, so only who wrote it counts. */
  private async assertMayCorrectPlaced(
    tx: TenantTransaction,
    principal: Principal,
    found: ListedReport,
    family: ReportFamily,
    changes: ReturnType<typeof amendmentChanges>,
  ): Promise<void> {
    const { projectId } = found.report;
    const named = new Set(
      changes
        .filter((one) => ['hindrance', 'note', 'visitor', 'blocker_link'].includes(one.target))
        .map((one) => one.id),
    );
    const placeless = [...family.visitors, ...family.blockerLinks].map((one) => ({
      ...one,
      locationId: null,
    }));
    const own = [...family.hindrances, ...family.notes, ...placeless].filter((one) =>
      named.has(one.id),
    );
    const places = own.flatMap((one) => (one.locationId === null ? [] : [one.locationId]));
    const paths = await this.reports.locationPaths(tx, projectId, places);
    const allowed = own.every((one) =>
      this.mayOnPlacedEntry(principal, projectId, found, one, paths),
    );
    if (!allowed) throw new ReportForbiddenError();
  }
}
