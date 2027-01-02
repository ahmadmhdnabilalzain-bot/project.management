import {
  type AddDsrEquipmentLineRequest,
  type AddDsrEvidenceRequest,
  type AddDsrWorkLineRequest,
  DSR_LIMITS,
  type UpdateDsrEquipmentLineRequest,
  type MarkDsrNotReportingRequest,
  type UpdateDsrSectionRequest,
  type UpdateDsrWorkLineRequest,
} from '@pm/contracts';
import type { Permission, Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { findSharedRecordUploaders } from '../../attachments/record-files.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { ProjectReadOnlyError } from '../site.errors.js';
import { ReportCommandBase, type OpenReport } from './report.base.js';
import { mayOnLine } from './report.access.js';
import {
  ReportForbiddenError,
  ReportNotEditableError,
  ReportNotFoundError,
  SectionEmptyError,
} from './report.errors.js';
import type { ReportFamily, ReportRepository, SectionRow } from './report.repository.js';

export const DSR_SECTION_RECORD_TYPE = 'dsr_section';

/**
 * Whose people do the work and may write a report. A section of any other company could never be
 * handed over, so the report could never be sent, and its draft would be shown to them.
 */
const SECTION_CLASSES = ['contractor', 'subcontractor'];

export interface SectionTarget {
  readonly principal: Principal;
  readonly projectId: string;
  readonly sectionId: string;
}

interface Found {
  readonly open: OpenReport;
  readonly section: SectionRow;
  readonly family: ReportFamily;
}

export const isOpen = (status: string): boolean => status === 'draft' || status === 'returned';

/** A section says what was done when it holds a line of work or of equipment (design 03, 4.3). */
export const hasLines = ({ workLines, equipmentLines }: ReportFamily, sectionId: string): boolean =>
  [...workLines, ...equipmentLines].some((line) => line.sectionId === sectionId);

/** A company reported without may still hand in while the report is open. */
export const isOpenSection = (status: string): boolean =>
  isOpen(status) || status === 'not_reporting';

/** A report is read and hashed as a whole, so what it takes has an end. */
function assertRoom(path: string, held: number, most: number, what: string): void {
  if (held >= most) {
    throw new RequestValidationError([
      { path, message: `the report already holds ${String(most)} ${what}` },
    ]);
  }
}

/** A company's part of a report: its narrative, work lines and evidence (design 03 section 3.1). */
export class ReportSectionService extends ReportCommandBase {
  constructor(
    database: Pick<Database, 'withScope'>,
    reports: ReportRepository,
    settings: SiteSettingsRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {
    super(database, reports, settings);
  }

  /** The compiler opens a company's section; a company with a login may also open its own. */
  open(
    principal: Principal,
    projectId: string,
    reportId: string,
    organisationId: string,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    const target = { principal, projectId, reportId };
    return this.inScope(principal, projectId, async (tx) => {
      const found = await this.writable(tx, target, 'dsr:create', {
        compilerOnly: organisationId !== principal.orgId,
      });
      // A company reads another's report only once it was sent. Were it then to open a section of
      // its own, the compiling company could not send the report again.
      if (found.report.ownerOrgId !== principal.orgId && !found.ownSection) {
        throw new ReportForbiddenError();
      }
      await this.assertReports(tx, projectId, organisationId);
      const { tenantId } = found.report;
      const created = await this.reports.insertSection(tx, {
        tenantId,
        projectId,
        reportId,
        ownerOrgId: organisationId,
        createdBy: principal.userId,
      });
      if (created) await this.record(tx, principal, 'daily_report.section_open', reportId);
      return { created, family: await this.familyOf(tx, projectId, principal, reportId) };
    });
  }

  /**
   * The compiling company reports without another company: one that left, or that has not handed
   * in. What that company wrote stays its own, and it may still hand in while the report is open.
   */
  markNotReporting(
    principal: Principal,
    projectId: string,
    reportId: string,
    { organisationId, reason }: MarkDsrNotReportingRequest,
  ): Promise<ReportFamily> {
    const target = { principal, projectId, reportId };
    return this.inScope(principal, projectId, async (tx) => {
      const found = await this.writable(tx, target, 'dsr:edit', { compilerOnly: true });
      if (organisationId === found.report.ownerOrgId) {
        throw new RequestValidationError([
          { path: 'body.organisationId', message: 'the compiling company reports itself' },
        ]);
      }
      const { sections } = await this.reports.family(tx, found);
      const section = sections.find((one) => one.ownerOrgId === organisationId);
      const marked = {
        status: 'not_reporting',
        notReportingReason: reason,
        notReportingBy: principal.userId,
      };
      if (section === undefined) {
        // A company that has no section yet must be one that could have had one.
        await this.assertReports(tx, projectId, organisationId);
        const { tenantId } = found.report;
        await this.reports.insertSection(tx, {
          ...marked,
          tenantId,
          projectId,
          reportId,
          ownerOrgId: organisationId,
          createdBy: principal.userId,
        });
      } else {
        if (!isOpenSection(section.status)) throw new ReportNotEditableError();
        await this.reports.updateSection(tx, section.id, {
          ...marked,
          updatedBy: principal.userId,
        });
      }
      await this.record(tx, principal, 'daily_report.section_not_reporting', reportId);
      return this.familyOf(tx, projectId, principal, reportId);
    });
  }

  update(
    target: SectionTarget,
    expectedRowVersion: number,
    patch: UpdateDsrSectionRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, { section, family }) => {
      this.assertVersion(expectedRowVersion, section.rowVersion);
      if (patch.noActivity && hasLines(family, section.id)) {
        throw new RequestValidationError([
          { path: 'body.noActivity', message: 'the section holds lines of work or equipment' },
        ]);
      }
      await this.reports.updateSection(tx, section.id, {
        ...patch,
        updatedBy: target.principal.userId,
      });
      return 'daily_report.section_update';
    });
  }

  /** It says what was done, or that nothing was, and goes to the compiling company. */
  submit(target: SectionTarget, expectedRowVersion: number): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:submit', async (tx, { section, family }) => {
      this.assertVersion(expectedRowVersion, section.rowVersion);
      if (!section.noActivity && !hasLines(family, section.id)) {
        throw new SectionEmptyError();
      }
      await this.reports.updateSection(tx, section.id, {
        status: 'submitted',
        submittedAt: new Date(),
        submittedBy: target.principal.userId,
        notReportingReason: null,
        notReportingBy: null,
        updatedBy: target.principal.userId,
      });
      return 'daily_report.section_submit';
    });
  }

  sendBack(target: SectionTarget, expectedRowVersion: number): Promise<ReportFamily> {
    const { principal, projectId } = target;
    return this.inScope(principal, projectId, async (tx) => {
      const { open, section } = await this.sectionOf(tx, target);
      const { report } = open;
      if (
        report.ownerOrgId !== principal.orgId ||
        !this.may(principal, 'dsr:review', projectId, open)
      ) {
        throw new ReportForbiddenError();
      }
      if (!open.active) throw new ProjectReadOnlyError();
      this.assertVersion(expectedRowVersion, section.rowVersion);
      if (section.status !== 'submitted' || !isOpen(report.status) || section.isCompilerSection) {
        throw new ReportNotEditableError();
      }
      await this.reports.updateSection(tx, section.id, {
        status: 'returned',
        updatedBy: principal.userId,
      });
      await this.record(tx, principal, 'daily_report.section_return', report.id);
      return this.familyOf(tx, projectId, principal, report.id);
    });
  }

  async addLine(
    target: SectionTarget,
    line: AddDsrWorkLineRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = true;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      if (line.clientId !== undefined) {
        const before = await this.reports.workLineByClientId(tx, section.id, line.clientId);
        if (before !== undefined) {
          created = false;
          return undefined;
        }
      }
      if (section.noActivity) {
        throw new RequestValidationError([
          { path: 'body', message: 'the section says there was no activity' },
        ]);
      }
      assertRoom('body', found.family.workLines.length, DSR_LIMITS.workLines, 'lines');
      await this.assertPlaces(tx, target.projectId, line);
      await this.assertMayWrite(tx, target, line);
      const { tenantId, projectId, ownerOrgId, id: sectionId } = section;
      await this.reports.insertWorkLine(tx, {
        ...line,
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        createdBy: target.principal.userId,
      });
      return 'daily_report.work_add';
    });
    return { created, family };
  }

  updateLine(
    target: SectionTarget,
    lineId: string,
    expectedRowVersion: number,
    line: UpdateDsrWorkLineRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const before = this.assertLine(found, lineId, expectedRowVersion);
      await this.assertPlaces(tx, target.projectId, line);
      await this.assertMayWrite(tx, target, before);
      await this.assertMayWrite(tx, target, line);
      await this.reports.updateWorkLine(tx, lineId, {
        wbsNodeId: line.wbsNodeId ?? null,
        workTypeText: line.workTypeText ?? null,
        locationId: line.locationId,
        disciplineCode: line.disciplineCode ?? null,
        description: line.description,
        lang: line.lang,
        quantityDone: line.quantityDone ?? null,
        uom: line.uom ?? null,
        updatedBy: target.principal.userId,
      });
      return 'daily_report.work_update';
    });
  }

  removeLine(
    target: SectionTarget,
    lineId: string,
    expectedRowVersion: number,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      await this.assertMayWrite(tx, target, this.assertLine(found, lineId, expectedRowVersion));
      await this.reports.updateWorkLine(tx, lineId, {
        deletedAt: new Date(),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.work_remove';
    });
  }

  async addEquipmentLine(
    target: SectionTarget,
    line: AddDsrEquipmentLineRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = true;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      if (line.clientId !== undefined) {
        const before = await this.reports.equipmentLineByClientId(tx, section.id, line.clientId);
        if (before !== undefined) {
          created = false;
          return undefined;
        }
      }
      if (section.noActivity) {
        throw new RequestValidationError([
          { path: 'body', message: 'the section says there was no activity' },
        ]);
      }
      const held = found.family.equipmentLines.length;
      assertRoom('body', held, DSR_LIMITS.equipmentLines, 'lines of equipment');
      const { tenantId, projectId, ownerOrgId, id: sectionId } = section;
      await this.reports.insertEquipmentLine(tx, {
        ...line,
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        createdBy: target.principal.userId,
      });
      return 'daily_report.equipment_add';
    });
    return { created, family };
  }

  updateEquipmentLine(
    target: SectionTarget,
    lineId: string,
    expectedRowVersion: number,
    line: UpdateDsrEquipmentLineRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      this.assertEquipmentLine(target, found, lineId, expectedRowVersion);
      await this.reports.updateEquipmentLine(tx, lineId, {
        ...line,
        updatedBy: target.principal.userId,
      });
      return 'daily_report.equipment_update';
    });
  }

  removeEquipmentLine(
    target: SectionTarget,
    lineId: string,
    expectedRowVersion: number,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      this.assertEquipmentLine(target, found, lineId, expectedRowVersion);
      await this.reports.updateEquipmentLine(tx, lineId, {
        deletedAt: new Date(),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.equipment_remove';
    });
  }

  async addEvidence(
    target: SectionTarget,
    body: AddDsrEvidenceRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = false;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      const files = await findSharedRecordUploaders(tx, DSR_SECTION_RECORD_TYPE, section.id);
      if (!files.some((file) => file.id === body.attachmentId)) {
        throw new RequestValidationError([
          { path: 'body.attachmentId', message: 'not a file of this section' },
        ]);
      }
      if (!found.family.evidence.some((one) => one.attachmentId === body.attachmentId)) {
        assertRoom('body', found.family.evidence.length, DSR_LIMITS.files, 'files');
      }
      const workLineId = body.workLineId ?? null;
      if (workLineId !== null) {
        const line = found.family.workLines.find(
          (one) => one.id === workLineId && one.sectionId === section.id,
        );
        if (line === undefined) {
          throw new RequestValidationError([
            { path: 'body.workLineId', message: 'not a line of this section' },
          ]);
        }
        await this.assertMayWrite(tx, target, line);
      }
      const { tenantId, projectId, ownerOrgId, id: sectionId } = section;
      created = await this.reports.insertEvidence(tx, {
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        attachmentId: body.attachmentId,
        workLineId,
        capturedAtDevice: body.capturedAtDevice ? new Date(body.capturedAtDevice) : null,
        queuedOffline: body.queuedOffline,
        createdBy: target.principal.userId,
      });
      return created ? 'daily_report.evidence_add' : undefined;
    });
    return { created, family };
  }

  private async assertReports(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<void> {
    const [eligible] = await this.settings.eligibleReporters(
      tx,
      projectId,
      [organisationId],
      SECTION_CLASSES,
    );
    if (eligible === undefined) {
      throw new RequestValidationError([
        { path: 'body.organisationId', message: 'not a company that reports on this project' },
      ]);
    }
  }

  private async sectionOf(tx: TenantTransaction, target: SectionTarget): Promise<Found> {
    const { principal, projectId, sectionId } = target;
    const reportId = await this.reports.reportIdOfSection(tx, sectionId);
    if (reportId === undefined) throw new ReportNotFoundError();
    const open = await this.readable(tx, { principal, projectId, reportId }, { lock: true });
    const family = await this.reports.family(tx, open);
    const section = family.sections.find((one) => one.id === sectionId);
    if (section === undefined) throw new ReportNotFoundError();
    return { open, section, family };
  }

  /**
   * Runs a write on the caller's own section while it and its report are open, and records it.
   * `work` answers the audited action, or nothing when it changed nothing.
   */
  private ownOpenSection(
    target: SectionTarget,
    permission: Permission,
    work: (tx: TenantTransaction, found: Found) => Promise<string | undefined>,
  ): Promise<ReportFamily> {
    const { principal, projectId } = target;
    return this.inScope(principal, projectId, async (tx) => {
      const found = await this.sectionOf(tx, target);
      const { open, section } = found;
      if (!open.active) throw new ProjectReadOnlyError();
      if (
        section.ownerOrgId !== principal.orgId ||
        !this.mayOnSection(principal, permission, projectId, open, principal.orgId)
      ) {
        throw new ReportForbiddenError();
      }
      if (!isOpenSection(section.status) || !isOpen(open.report.status)) {
        throw new ReportNotEditableError();
      }
      const action = await work(tx, found);
      if (action !== undefined) await this.record(tx, principal, action, open.report.id);
      return this.familyOf(tx, projectId, principal, open.report.id);
    });
  }

  private assertLine({ family, section }: Found, lineId: string, expected: number) {
    const line = family.workLines.find((one) => one.id === lineId && one.sectionId === section.id);
    if (line === undefined) throw new ReportNotFoundError();
    this.assertVersion(expected, line.rowVersion);
    return line;
  }

  /**
   * The caller's own line of equipment, on the version read. It has no trade and no place of its
   * own, so it stands where its report does; a role limited to its own records keeps to them.
   */
  private assertEquipmentLine(
    { principal, projectId }: SectionTarget,
    { family, section, open }: Found,
    lineId: string,
    expected: number,
  ): void {
    const line = family.equipmentLines.find(
      (one) => one.id === lineId && one.sectionId === section.id,
    );
    if (line === undefined) throw new ReportNotFoundError();
    if (!this.mayOnEntry(principal, projectId, open, line)) throw new ReportForbiddenError();
    this.assertVersion(expected, line.rowVersion);
  }

  /** The limits of the person by discipline and place, for a line as it is or as it would be. */
  private async assertMayWrite(
    tx: TenantTransaction,
    { principal, projectId }: SectionTarget,
    line: {
      locationId: string;
      disciplineCode?: string | null | undefined;
      createdBy?: string | null;
    },
  ): Promise<void> {
    const place = await this.reports.location(tx, projectId, line.locationId);
    const allowed =
      place !== undefined &&
      mayOnLine(principal, projectId, {
        ownerOrgId: principal.orgId,
        locationPath: place.path,
        disciplineCode: line.disciplineCode,
        ...(line.createdBy === undefined ? {} : { createdBy: line.createdBy }),
      });
    if (!allowed) throw new ReportForbiddenError();
  }

  private async assertPlaces(
    tx: TenantTransaction,
    projectId: string,
    line: UpdateDsrWorkLineRequest,
  ): Promise<void> {
    if ((await this.reports.location(tx, projectId, line.locationId)) === undefined) {
      throw new RequestValidationError([{ path: 'body.locationId', message: 'unknown place' }]);
    }
    const { wbsNodeId, workTypeText, quantityDone, uom } = line;
    if (wbsNodeId && !(await this.reports.isActivity(tx, projectId, wbsNodeId))) {
      throw new RequestValidationError([{ path: 'body.wbsNodeId', message: 'not an activity' }]);
    }
    if (!wbsNodeId && !workTypeText) {
      throw new RequestValidationError([
        { path: 'body.workTypeText', message: 'name an activity or the kind of work' },
      ]);
    }
    if ((quantityDone ?? null) === null ? Boolean(uom) : !uom) {
      throw new RequestValidationError([{ path: 'body.uom', message: 'a quantity has a unit' }]);
    }
  }

  private record(
    tx: TenantTransaction,
    principal: Principal,
    action: string,
    reportId: string,
  ): Promise<unknown> {
    return this.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'daily_site_report',
      recordId: reportId,
    });
  }
}
