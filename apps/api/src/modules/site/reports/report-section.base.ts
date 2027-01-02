import type { Permission, Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { ProjectReadOnlyError } from '../site.errors.js';
import { ReportCommandBase, type OpenReport } from './report.base.js';
import {
  ReportForbiddenError,
  ReportNotEditableError,
  ReportNotFoundError,
} from './report.errors.js';
import type { ReportFamily, ReportRepository, SectionRow } from './report.repository.js';

export interface SectionTarget {
  readonly principal: Principal;
  readonly projectId: string;
  readonly sectionId: string;
}

export interface Found {
  readonly open: OpenReport;
  readonly section: SectionRow;
  readonly family: ReportFamily;
}

export const isOpen = (status: string): boolean => status === 'draft' || status === 'returned';

/** A company reported without may still hand in while the report is open. */
export const isOpenSection = (status: string): boolean =>
  isOpen(status) || status === 'not_reporting';

/** A report is read and hashed as a whole, so what it takes has an end. */
export function assertRoom(path: string, held: number, most: number, what: string): void {
  if (held >= most) {
    throw new RequestValidationError([
      { path, message: `the report already holds ${String(most)} ${what}` },
    ]);
  }
}

/** Everything written into a company's section goes through here, so that no write skips a step. */
export class SectionCommandBase extends ReportCommandBase {
  constructor(
    database: Pick<Database, 'withScope'>,
    reports: ReportRepository,
    settings: SiteSettingsRepository,
    protected readonly audit: Pick<AuditWriter, 'record'>,
  ) {
    super(database, reports, settings);
  }

  protected async sectionOf(tx: TenantTransaction, target: SectionTarget): Promise<Found> {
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
  protected ownOpenSection(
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

  protected record(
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
