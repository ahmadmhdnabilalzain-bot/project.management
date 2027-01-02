import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { Clock } from '../../platform/events/clock.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { DEMO_RISKS, type DemoRisk } from './demo-risks.js';
import { risk } from './persistence/schema.js';
import { RiskCostService } from './risk-cost.service.js';
import type { RiskCaller, RiskDecisions } from './risk.decisions.js';
import { RiskService } from './risk.service.js';

export interface DemoRisksContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names. */
  readonly actorId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

export interface DemoRisksServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly grants: RecordGrantService;
  readonly audit: AuditWriter;
  readonly moneyGuard: MoneyGuard;
  readonly clock: Clock;
}

/** The seeder holds no role: row security and the register's own checks still apply. */
const SEEDER: Pick<RiskDecisions, 'require' | 'may'> = {
  require: () => Promise.resolve(),
  may: () => false,
};

/**
 * Writes the demo risks as their companies would, each in its own company's scope. A company that
 * has a risk of the title keeps it, so running it again adds only what is missing.
 */
export async function seedDemoRisks(
  services: DemoRisksServices,
  context: DemoRisksContext,
): Promise<void> {
  for (const spec of DEMO_RISKS) await seedRisk(services, context, spec);
}

async function seedRisk(
  services: DemoRisksServices,
  context: DemoRisksContext,
  spec: DemoRisk,
): Promise<void> {
  const { tenantId, projectId, actorId } = context;
  const orgId = organisationOf(context, spec.owner);
  const [seat] = await services.database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId))),
  );
  if (seat === undefined) throw new Error(`${spec.owner} is not on the demo project.`);
  const caller: RiskCaller = {
    principal: { userId: actorId, tenantId, orgId } as Principal,
    projectId,
    participantId: seat.participantId,
  };
  const scope = { tenantId, projectId, participantId: seat.participantId, partyOrgId: orgId };
  const risks = new RiskService({ ...services, decisions: SEEDER });
  const costs = new RiskCostService({ ...services, decisions: SEEDER });

  await services.database.withScope(scope, async (tx) => {
    const [known] = await tx
      .select({ id: risk.id })
      .from(risk)
      .where(and(eq(risk.ownerOrgId, orgId), eq(risk.title, spec.title)));
    if (known !== undefined) return;
    const created = await risks.create(tx, caller, {
      title: spec.title,
      category: spec.category,
      probability: spec.probability,
      impact: spec.impact,
      mitigation: spec.mitigation,
    });
    if (spec.sharedWith) {
      await risks.share(tx, caller, created.id, {
        organisationIds: spec.sharedWith.map((reference) => organisationOf(context, reference)),
      });
    }
    if (spec.cost) {
      await costs.write(
        tx,
        caller,
        created.id,
        {
          currency: 'AED',
          costImpactMinor: spec.cost.impactMinor,
          contingencyMinor: spec.cost.contingencyMinor,
        },
        undefined,
      );
    }
    if (spec.closeNote !== undefined) {
      await risks.close(tx, caller, created.id, { note: spec.closeNote }, created.rowVersion);
    }
  });
}

function organisationOf(context: DemoRisksContext, reference: string): string {
  const id = context.organisationIds.get(reference);
  if (id === undefined) throw new Error(`No demo company ${reference}.`);
  return id;
}
