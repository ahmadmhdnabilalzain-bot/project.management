import { and, eq } from 'drizzle-orm';
import type { Principal } from '@pm/policy';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from './contract-caller.js';
import { setContractValue } from './contract-commercial.repository.js';
import type { ContractRecords } from './contract-records.js';
import type { ContractRegisterService } from './contract-register.service.js';
import { DEMO_CONTRACTS, type DemoContract } from './demo-contracts.js';
import { contract } from './persistence/schema.js';

export interface DemoContractsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The person the audit trail names for the demo records. */
  readonly actorId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

export interface DemoContractsServices {
  readonly database: Pick<Database, 'withTenant' | 'withScope'>;
  readonly register: Pick<ContractRegisterService, 'create'>;
  readonly records: ContractRecords;
}

interface Party {
  readonly participantId: string;
  readonly organisationId: string;
  readonly partyClass: Principal['partyType'];
}

const MINOR_PER_AED = 100n;

/**
 * Writes the demo contracts as their employers would: one scoped transaction per contract, through
 * the register, with the same policies, triggers, audit entries and events as a request. A contract
 * whose reference exists is left alone, so running it again adds only what is missing.
 */
export async function seedDemoContracts(
  services: DemoContractsServices,
  context: DemoContractsContext,
): Promise<void> {
  const parties = await readParties(services.database, context);
  for (const spec of DEMO_CONTRACTS) {
    const employer = required(parties, spec.employer);
    const { tenantId, projectId } = context;
    const scope = {
      tenantId,
      projectId,
      participantId: employer.participantId,
      partyOrgId: employer.organisationId,
    };
    await services.database.withScope(scope, (tx) =>
      seedContract(tx, services, context, parties, spec),
    );
  }
}

async function seedContract(
  tx: TenantTransaction,
  { register, records }: DemoContractsServices,
  context: DemoContractsContext,
  parties: ReadonlyMap<string, Party>,
  spec: DemoContract,
): Promise<void> {
  if ((await contractId(tx, context.projectId, spec.id)) !== undefined) return;
  const caller = callerFor(context, required(parties, spec.employer));
  const parentContractId =
    spec.parent === undefined ? undefined : await contractId(tx, context.projectId, spec.parent);
  const created = await register.create(tx, caller, {
    kind: spec.kind,
    reference: referenceOf(spec.id),
    title: spec.title,
    parentContractId,
    contractForm: spec.contractForm,
    pricingBasis: spec.pricingBasis,
    parties: [
      [spec.employer, 'employer' as const] as const,
      [spec.contractor, 'contractor' as const] as const,
      ...(spec.roles ?? []),
    ].map(([company, role]) => ({
      participantId: required(parties, company).participantId,
      role,
    })),
  });
  const amount = BigInt(spec.amountAed) * MINOR_PER_AED;
  const value = { currency: 'AED', contractSumMinor: amount, contractSumAedMinor: amount };
  const stored = await setContractValue(tx, created.id, value, undefined);
  await records.valueChanged(tx, caller, created.id, stored.rowVersion);
}

const referenceOf = (seedId: string): string => seedId.toUpperCase();

async function contractId(
  tx: TenantTransaction,
  projectId: string,
  seedId: string,
): Promise<string | undefined> {
  const [row] = await tx
    .select({ id: contract.id })
    .from(contract)
    .where(and(eq(contract.projectId, projectId), eq(contract.reference, referenceOf(seedId))));
  return row?.id;
}

/** The register reads who the caller is, never their roles: the seeder holds none. */
function callerFor(context: DemoContractsContext, party: Party): ContractCaller {
  const principal: Principal = {
    userId: context.actorId,
    tenantId: context.tenantId,
    orgId: party.organisationId,
    partyType: party.partyClass,
    partyTypeId: '',
    suspended: false,
    assignments: [],
  };
  return { principal, projectId: context.projectId, participantId: party.participantId };
}

/** Every company of the project by its demo reference. */
async function readParties(
  database: DemoContractsServices['database'],
  context: DemoContractsContext,
): Promise<ReadonlyMap<string, Party>> {
  const rows = await database.withTenant(context.tenantId, (tx) =>
    tx
      .select({
        participantId: participants.id,
        organisationId: participants.organisationId,
        partyClass: participants.partyClass,
      })
      .from(participants)
      .where(eq(participants.projectId, context.projectId)),
  );
  const byOrganisation = new Map(rows.map((row) => [row.organisationId, row]));
  const parties = new Map<string, Party>();
  for (const [reference, organisationId] of context.organisationIds) {
    const row = byOrganisation.get(organisationId);
    if (row !== undefined) parties.set(reference, row as Party);
  }
  return parties;
}

function required(parties: ReadonlyMap<string, Party>, reference: string): Party {
  const party = parties.get(reference);
  if (party === undefined) {
    throw new Error(`Demo contracts: company "${reference}" is not on the project`);
  }
  return party;
}
