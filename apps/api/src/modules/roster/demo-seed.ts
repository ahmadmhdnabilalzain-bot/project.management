import { and, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { participants } from '../../platform/database/schema/participants.js';
import { DEMO_WORKERS } from './demo-workers.js';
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
 * Puts the demo workers on the demo project. It runs as the application role inside
 * `withTenant`, and binds each holder's scope, so the same policies and triggers apply as for a
 * user. A holder that already has workers is left alone, so running it again adds nothing.
 */
export async function seedDemoRoster(
  transaction: TenantTransaction,
  context: DemoRosterContext,
): Promise<void> {
  const { tenantId, projectId } = context;
  const tradeRows = await transaction.select({ id: trades.id, code: trades.code }).from(trades);
  const tradeIds = new Map(tradeRows.map((row) => [row.code, row.id]));

  for (const [company, employees] of Map.groupBy(DEMO_WORKERS, ([ref]) => ref)) {
    const employerOrgId = required(context.organisationIds, company, 'organisation');
    const ownerOrgId = (await isRecordOnly(transaction, projectId, employerOrgId))
      ? context.mainContractorOrgId
      : employerOrgId;
    await transaction.execute(
      sql`select set_config('app.project_id', ${projectId}, true), set_config('app.party_org_id', ${ownerOrgId}, true)`,
    );
    const existing = await transaction
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.employerOrgId, employerOrgId))
      .limit(1);
    if (existing.length > 0) continue;

    for (const [, tradeCode, fullName] of employees) {
      const holding = { tenantId, ownerOrgId, employerOrgId };
      const [worker] = await transaction
        .insert(workers)
        .values({ ...holding, fullName, isSynthetic: true })
        .returning({ id: workers.id });
      if (worker === undefined) throw new Error(`Demo roster: no worker row for ${company}`);
      await transaction.insert(projectPeople).values({
        ...holding,
        projectId,
        workerId: worker.id,
        tradeId: required(tradeIds, tradeCode, 'trade'),
        fromDate: context.fromDate,
        status: 'active',
      });
    }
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
