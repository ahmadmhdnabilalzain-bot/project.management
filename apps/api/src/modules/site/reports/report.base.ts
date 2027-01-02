import type { Permission, Principal } from '@pm/policy';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { assertTakesPart } from '../site-access.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { ProjectNotFoundError, ProjectReadOnlyError } from '../site.errors.js';
import { mayOnReport } from './report.access.js';
import {
  ReportForbiddenError,
  ReportNotEditableError,
  ReportNotFoundError,
} from './report.errors.js';
import type { ListedReport, ReportFamily, ReportRepository } from './report.repository.js';

export interface ReportTarget {
  readonly principal: Principal;
  readonly projectId: string;
  readonly reportId: string;
}

export type OpenReport = ListedReport & { readonly active: boolean };

/** What every command on a report does first, in one place so none can skip a step. */
export class ReportCommandBase {
  constructor(
    protected readonly database: Pick<Database, 'withScope'>,
    protected readonly reports: ReportRepository,
    protected readonly settings: SiteSettingsRepository,
  ) {}

  protected inScope<T>(
    principal: Principal,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = principal;
    return this.database.withScope({ tenantId, projectId, partyOrgId }, work);
  }

  protected async participation(tx: TenantTransaction, principal: Principal, projectId: string) {
    if (!(await this.settings.projectExists(tx, projectId))) throw new ProjectNotFoundError();
    return assertTakesPart(tx, projectId, principal.orgId);
  }

  /** The report as the caller may read it, else `404` whether or not it exists. */
  protected async readable(
    tx: TenantTransaction,
    { principal, projectId, reportId }: ReportTarget,
    { lock = false } = {},
  ): Promise<OpenReport> {
    const { active } = await this.participation(tx, principal, projectId);
    const visibility = { orgId: principal.orgId };
    const found = await this.reports.find(tx, projectId, visibility, reportId, { lock });
    if (found === undefined || !this.may(principal, 'dsr:view', projectId, found)) {
      throw new ReportNotFoundError();
    }
    return { ...found, active };
  }

  protected may(
    principal: Principal,
    permission: Permission,
    projectId: string,
    { report, locationPath, ownSection }: ListedReport,
    /**
     * Whose part of the report this is about: the caller's own where it has a section, else the
     * compiler's. An own-organisation role reads the reports its company writes in.
     */
    ownerOrgId: string = ownSection ? principal.orgId : report.ownerOrgId,
  ): boolean {
    return mayOnReport(principal, permission, projectId, {
      ownerOrgId,
      ...(locationPath === null ? {} : { locationPath }),
      ...(report.createdBy === null ? {} : { createdBy: report.createdBy }),
    });
  }

  /**
   * The same for a section. Who opened the report is not asked: a limit to one's own records counts
   * on the lines and the files in a section, never on the section.
   */
  protected mayOnSection(
    principal: Principal,
    permission: Permission,
    projectId: string,
    { locationPath }: ListedReport,
    ownerOrgId: string,
  ): boolean {
    return mayOnReport(principal, permission, projectId, {
      ownerOrgId,
      ...(locationPath === null ? {} : { locationPath }),
    });
  }

  /** An entry with no trade: judged by its place, else its report's, and by its author. */
  protected mayOnEntry(
    principal: Principal,
    projectId: string,
    report: ListedReport,
    entry: { ownerOrgId: string; createdBy: string | null; locationPath?: string | undefined },
  ): boolean {
    const { ownerOrgId, createdBy } = entry;
    const locationPath = entry.locationPath ?? report.locationPath;
    return mayOnReport(principal, 'dsr:edit', projectId, {
      ownerOrgId,
      // A line whose author is gone is nobody's own.
      createdBy: createdBy ?? '',
      ...(locationPath === null ? {} : { locationPath }),
    });
  }

  /**
   * An entry that may name a place of its own. One whose place cannot be found is refused: the
   * report's place is wider, and stands only for an entry that names none.
   */
  protected mayOnPlacedEntry(
    principal: Principal,
    projectId: string,
    report: ListedReport,
    entry: { ownerOrgId: string; createdBy: string | null; locationId: string | null },
    paths: ReadonlyMap<string, string>,
  ): boolean {
    if (entry.locationId === null) return this.mayOnEntry(principal, projectId, report, entry);
    const locationPath = paths.get(entry.locationId);
    return (
      locationPath !== undefined &&
      this.mayOnEntry(principal, projectId, report, { ...entry, locationPath })
    );
  }

  /** Locks the report and refuses unless the caller may write to it and it is still open. */
  protected async writable(
    tx: TenantTransaction,
    target: ReportTarget,
    permission: Permission,
    { compilerOnly = false } = {},
  ): Promise<OpenReport> {
    const found = await this.readable(tx, target, { lock: true });
    const { principal, projectId } = target;
    if (!found.active) throw new ProjectReadOnlyError();
    const { report } = found;
    const owner = compilerOnly ? report.ownerOrgId : principal.orgId;
    if (
      (compilerOnly && report.ownerOrgId !== principal.orgId) ||
      !this.may(principal, permission, projectId, found, owner)
    ) {
      throw new ReportForbiddenError();
    }
    if (report.status !== 'draft' && report.status !== 'returned') {
      throw new ReportNotEditableError();
    }
    return found;
  }

  protected assertVersion(expected: number, current: number): void {
    assertRowVersionMatches(expected, current);
  }

  protected async familyOf(
    tx: TenantTransaction,
    projectId: string,
    principal: Principal,
    reportId: string,
  ): Promise<ReportFamily> {
    const found = await this.reports.find(tx, projectId, { orgId: principal.orgId }, reportId);
    if (found === undefined) throw new ReportNotFoundError();
    return this.familyFor(tx, principal, found);
  }

  /** The report as this person reads it: a linked blocker is named only to who may see it. */
  protected async familyFor(
    tx: TenantTransaction,
    principal: Principal,
    found: ListedReport,
  ): Promise<ReportFamily> {
    const family = await this.reports.family(tx, found);
    const reader = { principal, projectId: found.report.projectId };
    return {
      ...family,
      seenBlockers: await this.reports.seenBlockers(tx, reader, family.blockerLinks),
    };
  }
}
