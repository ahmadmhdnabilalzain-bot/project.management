/**
 * The lists an installation needs before anybody can work: the site trades, the staff-document
 * catalogue and the site checklists (P-INSTALL). It composes the modules that own them, so it
 * stands outside `modules/`. A second run changes nothing, and a later release adds what is new.
 * The trades and checklists are only added to. The staff-document catalogue also takes over a
 * requirement it now states as law, and switches its document type on again.
 *
 * Two logins, because two rules differ: only the schema owner may write the system rows of the
 * catalogue and the trades, and the checklists are written as the application writes them.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { FormTemplateRepository } from '../modules/forms/form-template.repository.js';
import { SystemFormSeeder, type FormSeedReport } from '../modules/forms/seed/system-form-seeder.js';
import { seedTrades, tradeConflicts } from '../modules/roster/index.js';
import { seedPositionRequirements } from '../modules/platform/org-chart/index.js';
import { seedStaffDocumentCatalogue, type SeedReport } from '../modules/staff-documents/index.js';
import { AuditWriter } from '../platform/audit/audit-writer.js';
import type { Database } from '../platform/database/database.js';
import { organisations } from '../platform/database/schema/index.js';
import type { TenantTransaction } from '../platform/database/tenant-transaction.js';
import { Outbox } from '../platform/events/outbox.js';

const REFUSALS = {
  NO_INSTALLATION: 'The database holds no installation. Run install-first-admin first.',
  MANY_TENANTS: 'This database holds more than one tenant.',
  NO_HOST_COMPANY: 'The installation has no host company. Run install-first-admin first.',
} as const;

export type ListsRefusalCode = keyof typeof REFUSALS;

export class InstallationNotReady extends Error {
  constructor(readonly code: ListsRefusalCode) {
    super(REFUSALS[code]);
    this.name = 'InstallationNotReady';
  }
}

export interface ListsReport {
  /** False for a dry run: the counts say what a run would add. */
  readonly executed: boolean;
  readonly tenantId: string;
  readonly trades: number;
  /** Shipped trade codes the company holds under other names: left as they are. */
  readonly tradeConflicts: readonly string[];
  readonly staffDocuments: SeedReport;
  readonly checklists: FormSeedReport;
}

export interface FillLists {
  /** Connects as the schema owner. */
  readonly owner: Database;
  /** Connects as the application. */
  readonly app: Database;
  readonly execute: boolean;
  readonly logger: Pick<PinoLogger, 'info' | 'warn'>;
  readonly audit?: AuditWriter;
}

/** Any id that matches no row: the functions that name the tenant need none bound. */
const NO_TENANT_YET = '00000000-0000-0000-0000-000000000000';

export async function fillInstallationLists({
  owner,
  app,
  execute,
  logger,
  audit = new AuditWriter(),
}: FillLists): Promise<ListsReport> {
  const tenantId = await installationTenant(app);
  const hostOrgId = await hostCompany(app, tenantId);
  const inTransaction = execute ? committing : rollingBack;

  const forms = new SystemFormSeeder(
    { withTenant: (tenant, fn) => inTransaction(app, tenant, fn) },
    new FormTemplateRepository(),
    audit,
    new Outbox(),
    // A dry run keeps nothing, so the seeder must not report that it did.
    execute ? logger : { info: () => undefined, warn: () => undefined },
  );
  const checklists = await forms.seed({ tenantId, hostOrgId });

  const written = await inTransaction(owner, tenantId, async (tx) => {
    // Two runs take turns; the second one then sees what the first one added.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('pm.install.lists', 0))`);
    const trades = await seedTrades(tx, tenantId);
    const conflicting = await tradeConflicts(tx, tenantId);
    const staffDocuments = await seedStaffDocumentCatalogue(tx, tenantId);
    const positionRequirements = await seedPositionRequirements(tx, tenantId);
    const counts = {
      positionRequirements,
      trades,
      documentTypes: staffDocuments.documentTypes,
      staffRoles: staffDocuments.staffRoles,
      requirements: staffDocuments.requirements,
      lawRows: staffDocuments.lawRows.length,
      checklistVersions: checklists.versions,
    };
    if (Object.values(counts).some((count) => count > 0)) {
      await audit.record(tx, {
        actorType: 'system',
        action: 'installation.lists_filled',
        recordType: 'tenant',
        recordId: tenantId,
        after: counts,
      });
    }
    return { trades, tradeConflicts: conflicting, staffDocuments };
  });

  const report = { executed: execute, tenantId, ...written, checklists };
  warnAboutConflicts(report, logger);
  logger.info(
    report,
    execute ? 'Installation lists filled' : 'Dry run: nothing was written. Add --execute to write.',
  );
  return report;
}

/** A code the company already uses for a row of its own is left alone, and somebody must know. */
function warnAboutConflicts(report: ListsReport, logger: FillLists['logger']): void {
  const conflicts = {
    trades: report.tradeConflicts,
    documentTypes: report.staffDocuments.conflicts.documentTypes,
    staffRoles: report.staffDocuments.conflicts.staffRoles,
    checklists: report.checklists.conflicts,
  };
  if (Object.values(conflicts).some((codes) => codes.length > 0)) {
    logger.warn(conflicts, 'Some shipped rows were left out: their code is already in use');
  }
}

export async function installationTenant(app: Database): Promise<string> {
  const row = await app.withTenant(NO_TENANT_YET, async (tx) => {
    const result = await tx.execute<{ state: string; id: string | null }>(
      sql`select installation_tenant_state() as state, installation_tenant_id() as id`,
    );
    return result.rows[0];
  });
  if (row?.state === 'many') throw new InstallationNotReady('MANY_TENANTS');
  if (row?.id === null || row?.id === undefined) {
    throw new InstallationNotReady('NO_INSTALLATION');
  }
  return row.id;
}

export async function hostCompany(app: Database, tenantId: string): Promise<string> {
  const [host] = await app.withTenant(tenantId, (tx) =>
    tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(and(eq(organisations.tenantOwned, true), isNull(organisations.deletedAt))),
  );
  if (host === undefined) throw new InstallationNotReady('NO_HOST_COMPANY');
  return host.id;
}

type Work<T> = (transaction: TenantTransaction) => Promise<T>;

const committing = <T>(database: Database, tenantId: string, work: Work<T>): Promise<T> =>
  database.withTenant(tenantId, work);

/** Carries the result of a dry run out of the transaction it rolls back. */
class DryRun extends Error {
  constructor(readonly result: unknown) {
    super('Dry run: rolled back.');
    this.name = 'DryRun';
  }
}

async function rollingBack<T>(database: Database, tenantId: string, work: Work<T>): Promise<T> {
  try {
    return await database.withTenant(tenantId, async (tx) => {
      throw new DryRun(await work(tx));
    });
  } catch (error) {
    if (error instanceof DryRun) return error.result as T;
    throw error;
  }
}
