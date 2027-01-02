import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { BudgetCaller, BudgetDecisions } from './budget.decisions.js';
import { BudgetService } from './budget.service.js';
import { DEMO_COST_CODES, type DemoCostCode } from './demo-budget.js';

export interface DemoBudgetContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names. */
  readonly actorId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

export interface DemoBudgetServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/** The seeder holds no role: row security and the budget's own checks still apply. */
const SEEDER: Pick<BudgetDecisions, 'require' | 'may'> = {
  require: () => Promise.resolve(),
  may: () => true,
};

const FILS = 100;

/**
 * Writes the demo cost codes as their companies would, each in its own company's scope. A company
 * that has the code keeps it, so running it again adds only what is missing.
 */
export async function seedDemoBudgets(
  services: DemoBudgetServices,
  context: DemoBudgetContext,
): Promise<void> {
  for (const spec of DEMO_COST_CODES) await seedCode(services, context, spec);
}

async function seedCode(
  services: DemoBudgetServices,
  context: DemoBudgetContext,
  spec: DemoCostCode,
): Promise<void> {
  const { tenantId, projectId, actorId } = context;
  const orgId = context.organisationIds.get(spec.owner);
  if (orgId === undefined) throw new Error(`No demo company ${spec.owner}.`);
  const [seat] = await services.database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId))),
  );
  if (seat === undefined) throw new Error(`${spec.owner} is not on the demo project.`);
  const caller: BudgetCaller = {
    principal: { userId: actorId, tenantId, orgId } as Principal,
    projectId,
    participantId: seat.participantId,
  };
  const scope = { tenantId, projectId, participantId: seat.participantId, partyOrgId: orgId };
  const budgets = new BudgetService({ ...services, decisions: SEEDER });
  await services.database.withScope(scope, (tx) => writeCode(tx, budgets, caller, spec));
}

async function writeCode(
  tx: TenantTransaction,
  budgets: BudgetService,
  caller: BudgetCaller,
  spec: DemoCostCode,
): Promise<void> {
  const before = await budgets.read(tx, caller);
  if (before.items.some((item) => item.code === spec.code)) return;
  const id = await budgets.create(tx, caller, {
    code: spec.code,
    name: spec.name,
    budgetMinor: spec.budgetAed * FILS,
    forecastMinor: spec.forecastAed === undefined ? undefined : spec.forecastAed * FILS,
    currency: 'AED',
  });
  if (spec.commitments === undefined) return;
  const allocations = spec.commitments.map(([title, amountAed]) => {
    const found = before.contractChoices.find((choice) => choice.title === title);
    if (found === undefined) throw new Error(`${spec.owner} employs no contract "${title}".`);
    return { contractId: found.contractId, amountMinor: amountAed * FILS };
  });
  await budgets.commit(tx, caller, id, { allocations }, 1);
}
