import { and, eq } from 'drizzle-orm';
import type { Principal } from '@pm/policy';
import type { Database } from '../../platform/database/database.js';
import { addDays, type CivilDate, civilDate, dubaiDateOf } from '../../platform/calendar/index.js';
import { participants } from '../../platform/database/schema/participants.js';
import { projects } from '../../platform/database/schema/projects.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from './contract-caller.js';
import { insertContractDate } from './contract-dates.repository.js';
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
  /** The day the demo is made, `YYYY-MM-DD`; today on a Dubai site when absent. */
  readonly today?: string;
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

/** What every contract of one run is written with. */
interface Demo {
  readonly parties: ReadonlyMap<string, Party>;
  readonly references: ReadonlyMap<string, string>;
  readonly today: CivilDate;
}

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
  const demo: Demo = {
    parties,
    references: await demoReferences(services.database, context),
    today: context.today === undefined ? dubaiDateOf(new Date()) : civilDate(context.today),
  };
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
      seedContract(tx, services, context, demo, spec),
    );
  }
}

async function seedContract(
  tx: TenantTransaction,
  { register, records }: DemoContractsServices,
  context: DemoContractsContext,
  { parties, references, today }: Demo,
  spec: DemoContract,
): Promise<void> {
  const reference = required(references, spec.id);
  if ((await contractId(tx, context.projectId, reference)) !== undefined) return;
  const caller = callerFor(context, required(parties, spec.employer));
  const parentContractId =
    spec.parent === undefined
      ? undefined
      : await contractId(tx, context.projectId, required(references, spec.parent));
  const created = await register.create(tx, caller, {
    kind: spec.kind,
    reference,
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
  if (spec.completionDay !== undefined) {
    const dateAfter = addDays(today, spec.completionDay);
    await recordCompletion(tx, records, caller, created.id, dateAfter);
  }
}

/** The first date of the ledger, as its employer records it; the trigger checks who that is. */
async function recordCompletion(
  tx: TenantTransaction,
  records: ContractRecords,
  caller: ContractCaller,
  contractId: string,
  dateAfter: CivilDate,
): Promise<void> {
  const entry = { contractId, seq: 1, daysDelta: 0, dateAfter };
  await insertContractDate(tx, {
    ...entry,
    tenantId: caller.principal.tenantId,
    projectId: caller.projectId,
    kind: 'initial',
    reason: 'As stated in the contract.',
    enteredByParticipantId: caller.participantId,
  });
  await records.dateAppended(tx, caller, { ...entry, eotClaimId: null });
}

/**
 * Each demo contract's number, in the form of the `CTR` series on the project's code, in the order
 * of the list. Invented for the demo: the seed file gives none. The series passes over a number
 * that was typed, so a contract written later takes the next free one.
 */
async function demoReferences(
  database: DemoContractsServices['database'],
  { tenantId, projectId }: DemoContractsContext,
): Promise<ReadonlyMap<string, string>> {
  const [project] = await database.withTenant(tenantId, (tx) =>
    tx.select({ code: projects.code }).from(projects).where(eq(projects.id, projectId)),
  );
  const code = project?.code;
  if (!code) throw new Error('Demo contracts: the project has no code to number them with');
  return new Map(DEMO_CONTRACTS.map(({ id }) => [id, demoContractReference(code, id)]));
}

/** The number of one demo contract, for the seeds that hang records on it. */
export function demoContractReference(projectCode: string, seedId: string): string {
  const position = DEMO_CONTRACTS.findIndex(({ id }) => id === seedId) + 1;
  if (position === 0) throw new Error(`Demo contracts: "${seedId}" is not in the list`);
  return `CTR-${projectCode}-${String(position).padStart(4, '0')}`;
}

async function contractId(
  tx: TenantTransaction,
  projectId: string,
  reference: string,
): Promise<string | undefined> {
  const [row] = await tx
    .select({ id: contract.id })
    .from(contract)
    .where(and(eq(contract.projectId, projectId), eq(contract.reference, reference)));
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

function required<T>(entries: ReadonlyMap<string, T>, key: string): T {
  const entry = entries.get(key);
  if (entry === undefined) throw new Error(`Demo contracts: "${key}" is not on the project`);
  return entry;
}
