import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { Clock } from '../../platform/events/clock.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { listContracts } from '../contracts/index.js';
import { BackChargeService } from './back-charge.service.js';
import { DEMO_SUBCONTRACTS, type DemoSubcontract } from './demo-records.js';
import type { SubcontractCaller, SubcontractDecisions } from './subcontracts.decisions.js';
import { SubcontractService, termsOf } from './subcontracts.service.js';

export interface DemoSubcontractsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names. */
  readonly actorId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

export interface DemoSubcontractsServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly audit: AuditWriter;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly clock: Clock;
}

/** The seeder holds no role: row security and the employer check still apply. */
const SEEDER: Pick<SubcontractDecisions, 'require' | 'may'> = {
  require: () => Promise.resolve(),
  may: () => true,
};

async function seedOne(
  services: DemoSubcontractsServices,
  context: DemoSubcontractsContext,
  spec: DemoSubcontract,
): Promise<void> {
  const { tenantId, projectId, actorId } = context;
  const orgId = context.organisationIds.get(spec.contractor);
  if (orgId === undefined) throw new Error(`No demo company ${spec.contractor}.`);
  const [seat] = await services.database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId))),
  );
  if (seat === undefined) throw new Error(`${spec.contractor} is not on the demo project.`);
  const { participantId } = seat;
  const caller: SubcontractCaller = {
    principal: { userId: actorId, tenantId, orgId } as Principal,
    projectId,
    participantId,
  };
  const deps = { ...services, decisions: SEEDER };
  const subcontracts = new SubcontractService(deps);
  const charges = new BackChargeService(deps);
  const scope = { tenantId, projectId, participantId, partyOrgId: orgId };
  await services.database.withScope(scope, async (tx) => {
    const held = await listContracts(tx, { kind: 'subcontract', participantId });
    const found = held.find((one) => one.title === spec.contractTitle);
    if (found === undefined) throw new Error(`No demo contract "${spec.contractTitle}".`);
    // A subcontract that has terms was seeded before.
    if ((await termsOf(tx, found.id)).length > 0) return;
    await subcontracts.addTerms(tx, caller, found.id, spec.terms);
    if (spec.charge === undefined) return;
    const { notifiedDaysAgo, ...stated } = spec.charge;
    const made = await charges.raise(tx, caller, found.id, { ...stated, currency: 'AED' });
    if (notifiedDaysAgo === undefined) return;
    const notifiedOn = addDays(dubaiDateOf(services.clock.now()), -notifiedDaysAgo);
    await charges.notify(tx, caller, made.id, { notifiedOn }, 1);
  });
}

/** Running again adds nothing. */
export async function seedDemoSubcontracts(
  services: DemoSubcontractsServices,
  context: DemoSubcontractsContext,
): Promise<void> {
  for (const spec of DEMO_SUBCONTRACTS) await seedOne(services, context, spec);
}
