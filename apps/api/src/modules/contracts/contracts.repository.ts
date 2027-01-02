/**
 * The WSH side of the contract register: headers and who is on them. Nothing here reads a CON table,
 * so it is safe for any participant of the project (design section 5). Every function runs in the
 * caller's `withScope` transaction; row security is the filter.
 */
import { and, asc, eq, gt, sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  CONTRACT_ROLES,
  type ContractForm,
  type ContractKind,
  type ContractRole,
  type PricingBasis,
} from './contract-values.js';
import { contract, contractParty } from './persistence/schema.js';

export interface ContractHeader {
  readonly id: string;
  readonly projectId: string;
  readonly kind: ContractKind;
  readonly contractForm: ContractForm | null;
  readonly pricingBasis: PricingBasis | null;
  readonly parentContractId: string | null;
  readonly isPrimary: boolean;
  readonly reference: string;
  readonly title: string | null;
  readonly createdByParticipantId: string;
  readonly rowVersion: number;
}

export interface ContractPartyRow {
  readonly contractId: string;
  readonly participantId: string;
  readonly role: ContractRole;
}

export interface ContractFilter {
  readonly kind?: ContractKind | undefined;
  readonly parentContractId?: string | undefined;
  /** Only contracts this participant holds a role on. */
  readonly participantId?: string | undefined;
  /** Keyset page: only references after this one. The reference is unique within a project. */
  readonly afterReference?: string;
  readonly limit?: number;
}

const HEADER = {
  id: contract.id,
  projectId: contract.projectId,
  kind: contract.kind,
  contractForm: contract.contractForm,
  pricingBasis: contract.pricingBasis,
  parentContractId: contract.parentContractId,
  isPrimary: contract.isPrimary,
  reference: contract.reference,
  title: contract.title,
  createdByParticipantId: contract.createdByParticipantId,
  rowVersion: contract.rowVersion,
};

async function headers(
  tx: TenantTransaction,
  where: SQL | undefined,
  limit?: number,
): Promise<ContractHeader[]> {
  const query = tx.select(HEADER).from(contract).where(where).orderBy(asc(contract.reference));
  const rows = await (limit === undefined ? query : query.limit(limit));
  // The CHECK constraints bound the three text columns to these unions.
  return rows as ContractHeader[];
}

export async function getContract(
  tx: TenantTransaction,
  contractId: string,
): Promise<ContractHeader | null> {
  const [header] = await headers(tx, eq(contract.id, contractId));
  return header ?? null;
}

export function listContracts(
  tx: TenantTransaction,
  filter: ContractFilter = {},
): Promise<ContractHeader[]> {
  const { kind, parentContractId, participantId, afterReference, limit } = filter;
  return headers(
    tx,
    and(
      kind === undefined ? undefined : eq(contract.kind, kind),
      parentContractId === undefined ? undefined : eq(contract.parentContractId, parentContractId),
      participantId === undefined
        ? undefined
        : sql`exists (select 1 from ${contractParty} where ${contractParty.contractId} = ${contract.id} and ${contractParty.participantId} = ${participantId})`,
      afterReference === undefined ? undefined : gt(contract.reference, afterReference),
    ),
    limit,
  );
}

export async function primaryMainContract(tx: TenantTransaction): Promise<ContractHeader | null> {
  const [header] = await headers(tx, eq(contract.isPrimary, true));
  return header ?? null;
}

export async function contractParties(
  tx: TenantTransaction,
  contractId: string,
): Promise<ContractPartyRow[]> {
  const rows = await tx
    .select({
      contractId: contractParty.contractId,
      participantId: contractParty.participantId,
      role: contractParty.role,
    })
    .from(contractParty)
    .where(eq(contractParty.contractId, contractId))
    .orderBy(asc(contractParty.role), asc(contractParty.participantId));
  return rows as ContractPartyRow[];
}

/** Every contract the participant is a party of. Not an authorisation check. */
export async function contractsOfParticipant(
  tx: TenantTransaction,
  participantId: string,
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ contractId: contractParty.contractId })
    .from(contractParty)
    .where(eq(contractParty.participantId, participantId));
  return rows.map((row) => row.contractId);
}

export type ParticipantContracts =
  | { readonly status: 'none' }
  | { readonly status: 'one'; readonly contractId: string }
  | { readonly status: 'many'; readonly contractIds: readonly string[] };

/** The contracts under which a participant holds a role. Not an authorisation check. */
export async function contractsForParticipant(
  tx: TenantTransaction,
  query: {
    readonly participantId: string;
    readonly role: ContractRole;
    readonly kind?: ContractKind;
  },
): Promise<ParticipantContracts> {
  const rows = await tx
    .select({ contractId: contractParty.contractId })
    .from(contractParty)
    .innerJoin(contract, eq(contract.id, contractParty.contractId))
    .where(
      and(
        eq(contractParty.participantId, query.participantId),
        eq(contractParty.role, query.role),
        query.kind === undefined ? undefined : eq(contract.kind, query.kind),
      ),
    )
    .orderBy(asc(contract.reference));
  const [first, ...rest] = rows.map((row) => row.contractId);
  if (first === undefined) {
    return { status: 'none' };
  }
  return rest.length === 0
    ? { status: 'one', contractId: first }
    : { status: 'many', contractIds: [first, ...rest] };
}

/**
 * Who oversees a subcontractor or supplier: the employers of the contracts it performs. The fact is
 * WSH and carries no money.
 */
export async function employersOf(tx: TenantTransaction, participantId: string): Promise<string[]> {
  const rows = await tx.execute<{ participant_id: string }>(sql`
    select distinct employer.participant_id
      from contract_party performer
      join contract c on c.id = performer.contract_id
      join contract_party employer
        on employer.contract_id = c.id and employer.role = 'employer'
     where performer.participant_id = ${participantId} and performer.role = 'contractor'
       and c.kind in ('subcontract', 'supply')
     order by 1`);
  return rows.rows.map((row) => row.participant_id);
}

/** The participants holding each role on a contract, for callers that address a role. */
export async function roleHolders(
  tx: TenantTransaction,
  contractId: string,
): Promise<Readonly<Record<ContractRole, readonly string[]>>> {
  const parties = await contractParties(tx, contractId);
  return Object.fromEntries(
    CONTRACT_ROLES.map((role) => [
      role,
      parties.filter((party) => party.role === role).map((party) => party.participantId),
    ]),
  ) as unknown as Record<ContractRole, readonly string[]>;
}
