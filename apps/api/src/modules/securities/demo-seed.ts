import type { Principal } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { listContracts } from '../contracts/index.js';
import { DEMO_BONDS, DEMO_POLICIES } from './demo-securities.js';
import { bond, insurancePolicy } from './persistence/schema.js';
import type { SecurityCaller, SecurityDecisions } from './securities.decisions.js';
import { BondService, PolicyService } from './securities.services.js';

export interface DemoSecuritiesContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names. */
  readonly actorId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

export interface DemoSecuritiesServices {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly audit: AuditWriter;
  readonly moneyGuard: MoneyGuard;
  readonly clock: Clock;
}

/** The seeder holds no role: row security and the money side of the contract still apply. */
const SEEDER: Pick<SecurityDecisions, 'require' | 'may'> = {
  require: () => Promise.resolve(),
  may: () => true,
};

const FILS_PER_DIRHAM = 100;
const fils = (dirhams: number) => dirhams * FILS_PER_DIRHAM;

interface Seeding {
  readonly tx: TenantTransaction;
  readonly caller: SecurityCaller;
  readonly contractId: string;
}

/** Runs `write` as the contractor of the named contract, in that company's own scope. */
async function asContractor(
  services: DemoSecuritiesServices,
  context: DemoSecuritiesContext,
  target: { readonly contractor: string; readonly contractTitle: string },
  write: (seeding: Seeding) => Promise<void>,
): Promise<void> {
  const { tenantId, projectId, actorId } = context;
  const orgId = context.organisationIds.get(target.contractor);
  if (orgId === undefined) throw new Error(`No demo company ${target.contractor}.`);
  const [seat] = await services.database.withTenant(tenantId, (tx) =>
    tx
      .select({ participantId: participants.id })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId))),
  );
  if (seat === undefined) throw new Error(`${target.contractor} is not on the demo project.`);
  const { participantId } = seat;
  const caller: SecurityCaller = {
    principal: { userId: actorId, tenantId, orgId } as Principal,
    projectId,
    participantId,
  };
  const scope = { tenantId, projectId, participantId, partyOrgId: orgId };
  await services.database.withScope(scope, async (tx) => {
    const held = await listContracts(tx, { participantId });
    const found = held.find((one) => one.title === target.contractTitle);
    if (found === undefined) throw new Error(`No demo contract "${target.contractTitle}".`);
    await write({ tx, caller, contractId: found.id });
  });
}

/** A company's record of the same name and number of days keeps: running again adds nothing. */
export async function seedDemoSecurities(
  services: DemoSecuritiesServices,
  context: DemoSecuritiesContext,
): Promise<void> {
  const today = dubaiDateOf(services.clock.now());
  const deps = { ...services, decisions: SEEDER };
  const bonds = new BondService(deps);
  const policies = new PolicyService(deps);

  for (const spec of DEMO_BONDS) {
    await asContractor(services, context, spec, async ({ tx, caller, contractId }) => {
      const [known] = await tx
        .select({ id: bond.id })
        .from(bond)
        .where(and(eq(bond.contractId, contractId), eq(bond.kind, spec.kind)));
      if (known !== undefined) return;
      const made = await bonds.create(tx, caller, {
        contractId,
        kind: spec.kind,
        issuerName: spec.by,
        issuedOn: addDays(today, spec.startsDay),
        expiresOn: addDays(today, spec.expiresDay),
      });
      const value = { currency: 'AED', valueMinor: fils(spec.valueAed), bondNumber: spec.number };
      await bonds.writeValue(tx, caller, made.id, value, undefined);
    });
  }

  for (const spec of DEMO_POLICIES) {
    await asContractor(services, context, spec, async ({ tx, caller, contractId }) => {
      const [known] = await tx
        .select({ id: insurancePolicy.id })
        .from(insurancePolicy)
        .where(
          and(eq(insurancePolicy.contractId, contractId), eq(insurancePolicy.class, spec.class)),
        );
      if (known !== undefined) return;
      const made = await policies.create(tx, caller, {
        contractId,
        class: spec.class,
        insurerName: spec.by,
        insuredParties: spec.insuredParties,
        startsOn: addDays(today, spec.startsDay),
        expiresOn: addDays(today, spec.expiresDay),
      });
      const value = {
        currency: 'AED',
        policyNumber: spec.number,
        limitMinor: fils(spec.limitAed),
        deductibleMinor: fils(spec.deductibleAed),
        premiumMinor: fils(spec.premiumAed),
      };
      await policies.writeValue(tx, caller, made.id, value, undefined);
    });
  }
}
