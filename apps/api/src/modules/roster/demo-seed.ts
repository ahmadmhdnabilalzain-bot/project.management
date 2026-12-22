import { and, eq } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { participants } from '../../platform/database/schema/participants.js';
import { DEMO_WORKERS, type DemoWorker } from './demo-workers.js';
import { projectPeople, trades, workers } from './roster.schema.js';

export interface DemoRosterContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Holds the workers of every record-only employer. */
  readonly mainContractorOrgId: string;
  /** Demo company reference (`dom-quillon-hvac`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /** `YYYY-MM-DD`, the first day of every demo assignment. */
  readonly fromDate: string;
}

/**
 * Puts the demo workers on the demo project. It runs as the application role and opens one scoped
 * transaction per holder, so the same policies and triggers apply as for a user. A company that
 * already has workers is left alone, so running it again adds nothing.
 */
export async function seedDemoRoster(
  database: Pick<Database, 'withTenant' | 'withScope'>,
  context: DemoRosterContext,
): Promise<void> {
  const { tenantId, projectId } = context;
  const plan = await database.withTenant(tenantId, (transaction) =>
    planRoster(transaction, context),
  );

  for (const [partyOrgId, companies] of Map.groupBy(plan.companies, (company) => company.holder)) {
    await database.withScope({ tenantId, projectId, partyOrgId }, async (transaction) => {
      for (const company of companies) {
        await seedCompany(transaction, context, company, plan.tradeIds);
      }
    });
  }
}

interface Company {
  readonly reference: string;
  readonly employerOrgId: string;
  readonly holder: string;
  readonly employees: readonly DemoWorker[];
}

/** Who holds each demo company's people, and the trade ids. Reads tenant-wide reference rows. */
async function planRoster(
  transaction: TenantTransaction,
  context: DemoRosterContext,
): Promise<{ companies: Company[]; tradeIds: ReadonlyMap<string, string> }> {
  const tradeRows = await transaction.select({ id: trades.id, code: trades.code }).from(trades);
  const companies: Company[] = [];
  for (const [reference, employees] of Map.groupBy(DEMO_WORKERS, ([ref]) => ref)) {
    const employerOrgId = required(context.organisationIds, reference, 'organisation');
    const holder = (await isRecordOnly(transaction, context.projectId, employerOrgId))
      ? context.mainContractorOrgId
      : employerOrgId;
    companies.push({ reference, employerOrgId, holder, employees });
  }
  return { companies, tradeIds: new Map(tradeRows.map((row) => [row.code, row.id])) };
}

async function seedCompany(
  transaction: TenantTransaction,
  context: DemoRosterContext,
  { reference, employerOrgId, holder, employees }: Company,
  tradeIds: ReadonlyMap<string, string>,
): Promise<void> {
  const existing = await transaction
    .select({ id: workers.id })
    .from(workers)
    .where(eq(workers.employerOrgId, employerOrgId))
    .limit(1);
  if (existing.length > 0) return;

  const holding = { tenantId: context.tenantId, ownerOrgId: holder, employerOrgId };
  for (const [, tradeCode, fullName] of employees) {
    const [worker] = await transaction
      .insert(workers)
      .values({ ...holding, fullName, isSynthetic: true })
      .returning({ id: workers.id });
    if (worker === undefined) throw new Error(`Demo roster: no worker row for ${reference}`);
    await transaction.insert(projectPeople).values({
      ...holding,
      projectId: context.projectId,
      workerId: worker.id,
      tradeId: required(tradeIds, tradeCode, 'trade'),
      fromDate: context.fromDate,
      status: 'active',
    });
  }
}

async function isRecordOnly(
  transaction: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<boolean> {
  const rows = await transaction
    .select({ accessMode: participants.accessMode })
    .from(participants)
    .where(
      and(eq(participants.projectId, projectId), eq(participants.organisationId, organisationId)),
    );
  if (rows.length === 0) {
    throw new Error(`Demo roster: organisation ${organisationId} is not on the project`);
  }
  return rows.every((row) => row.accessMode === 'record_only');
}

function required(ids: ReadonlyMap<string, string>, key: string, kind: string): string {
  const id = ids.get(key);
  if (id === undefined) throw new Error(`Demo roster: unknown ${kind} "${key}"`);
  return id;
}
