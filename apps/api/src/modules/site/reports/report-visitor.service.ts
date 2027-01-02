import {
  type AddDsrVisitorRequest,
  DSR_VISITOR_LIMITS,
  PARTY_CLASSES,
  type UpdateDsrVisitorRequest,
  visitorFault,
} from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  assertRoom,
  type Found,
  SectionCommandBase,
  type SectionTarget,
} from './report-section.base.js';
import { ReportForbiddenError, ReportNotFoundError } from './report.errors.js';
import type { ReportFamily, VisitorRow } from './report.repository.js';

/** Who visited that day: the visits of a company's section (design 03 section 3.1). */
export class ReportVisitorService extends SectionCommandBase {
  async add(
    target: SectionTarget,
    { clientId, ...request }: AddDsrVisitorRequest,
  ): Promise<{ created: boolean; family: ReportFamily }> {
    let created = true;
    const family = await this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      const { section } = found;
      if (clientId !== undefined) {
        const before = await this.reports.visitorByClientId(tx, section.id, clientId);
        if (before !== undefined) {
          created = false;
          return undefined;
        }
      }
      assertRoom('body', found.family.visitors.length, DSR_VISITOR_LIMITS.perReport, 'visits');
      await this.assertConsistent(tx, target.projectId, request);
      const { userId: createdBy } = target.principal;
      const { tenantId, projectId, id: sectionId, ownerOrgId } = section;
      this.assertMayWrite(target, found, { ownerOrgId, createdBy });
      await this.reports.insertVisitor(tx, {
        ...toColumns(request),
        clientId: clientId ?? null,
        tenantId,
        projectId,
        sectionId,
        ownerOrgId,
        createdBy,
      });
      return 'daily_report.visitor_add';
    });
    return { created, family };
  }

  update(
    target: SectionTarget,
    visitorId: string,
    expectedRowVersion: number,
    request: UpdateDsrVisitorRequest,
  ): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      this.held(target, found, visitorId, expectedRowVersion);
      await this.assertConsistent(tx, target.projectId, request);
      await this.reports.updateVisitor(tx, visitorId, {
        ...toColumns(request),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.visitor_update';
    });
  }

  remove(target: SectionTarget, visitorId: string, expected: number): Promise<ReportFamily> {
    return this.ownOpenSection(target, 'dsr:edit', async (tx, found) => {
      this.held(target, found, visitorId, expected);
      await this.reports.updateVisitor(tx, visitorId, {
        deletedAt: new Date(),
        updatedBy: target.principal.userId,
      });
      return 'daily_report.visitor_remove';
    });
  }

  /** The caller's own record of a visit, one they may change, on the version read. */
  private held(
    target: SectionTarget,
    found: Found,
    visitorId: string,
    expected: number,
  ): VisitorRow {
    const row = found.family.visitors.find(
      (one) => one.id === visitorId && one.sectionId === found.section.id,
    );
    if (row === undefined) throw new ReportNotFoundError();
    this.assertMayWrite(target, found, row);
    this.assertVersion(expected, row.rowVersion);
    return row;
  }

  /** A visit names no place, so only the authorship limit of the writer counts. */
  private assertMayWrite(
    { principal, projectId }: SectionTarget,
    { open }: Found,
    entry: { ownerOrgId: string; createdBy: string | null },
  ): void {
    const placed = { ...entry, locationId: null };
    if (!this.mayOnPlacedEntry(principal, projectId, open, placed, new Map())) {
      throw new ReportForbiddenError();
    }
  }

  private async assertConsistent(
    tx: TenantTransaction,
    projectId: string,
    request: UpdateDsrVisitorRequest,
  ): Promise<void> {
    const fault = visitorFault(request);
    if (fault !== null) {
      throw new RequestValidationError([{ path: `body.${fault.field}`, message: fault.message }]);
    }
    const { visitorOrgId } = request;
    if (visitorOrgId === null) return;
    const [known] = await this.settings.eligibleReporters(
      tx,
      projectId,
      [visitorOrgId],
      PARTY_CLASSES,
    );
    if (known === undefined) {
      throw new RequestValidationError([
        { path: 'body.visitorOrgId', message: 'not a company of this project' },
      ]);
    }
  }
}

const toColumns = ({ timeIn, timeOut, ...request }: UpdateDsrVisitorRequest) => ({
  ...request,
  timeIn: new Date(timeIn),
  timeOut: timeOut === null ? null : new Date(timeOut),
});
