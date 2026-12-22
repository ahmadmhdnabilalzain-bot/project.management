/**
 * The register itself: headers and parties, which every participant of the project reads and the
 * employer's side writes. No amount passes through here except to the value port on creation.
 * Every method runs in the caller's scoped transaction; the permission is the route's.
 */
import type { Contract, ContractParty, CreateContract, UpdateContract } from '@pm/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type { ContractCaller } from './contract-caller.js';
import {
  contractForbidden,
  contractNotFound,
  redactedDatabaseError,
  staleContract,
  toContractError,
  ContractError,
} from './contract-errors.js';
import { lockAppointment } from './contract-lock.js';
import type { ContractRecords } from './contract-records.js';
import { assertStageAllowsKind } from './contract-stage.js';
import type { ContractRole } from './contract-values.js';
import {
  contractParties,
  type ContractFilter,
  getContract,
  listContracts,
} from './contracts.repository.js';
import { contract } from './persistence/schema.js';

const CONTRACT_SERIES = 'CTR';
const EMPLOYER: ContractRole = 'employer';

export interface ContractRegisterDependencies {
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly records: ContractRecords;
}

export interface ContractPage {
  readonly items: readonly Contract[];
  /** The last reference of a full page. */
  readonly next: string | null;
}

/** Runs a statement that the database may refuse, and reports the refusal as ours. */
async function refusable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ContractError) throw error;
    throw toContractError(error) ?? redactedDatabaseError(error);
  }
}

/**
 * The developer side writes only contracts its own company is a party to (PARTIES 6.1). A contractor
 * may also register a contract for a record-only subcontractor, which the database governs.
 */
function assertOwnCompanyIsParty(caller: ContractCaller, input: CreateContract): void {
  if (caller.principal.partyType !== 'developer') return;
  if (!input.parties.some((party) => party.participantId === caller.participantId)) {
    throw contractForbidden();
  }
}

export class ContractRegisterService {
  constructor(private readonly deps: ContractRegisterDependencies) {}

  async list(
    tx: TenantTransaction,
    filter: ContractFilter & { readonly limit: number },
  ): Promise<ContractPage> {
    const rows = await listContracts(tx, { ...filter, limit: filter.limit + 1 });
    const items = rows.slice(0, filter.limit);
    const next = rows.length > filter.limit ? (items.at(-1)?.reference ?? null) : null;
    return { items, next };
  }

  async get(tx: TenantTransaction, contractId: string): Promise<Contract> {
    const header = await getContract(tx, contractId);
    if (header === null) throw contractNotFound();
    return header;
  }

  async parties(tx: TenantTransaction, contractId: string): Promise<ContractParty[]> {
    await this.get(tx, contractId);
    const rows = await contractParties(tx, contractId);
    return rows.map(({ participantId, role }) => ({ participantId, role }));
  }

  /** Header and parties: all of the contract or none of it. The value is the money service's. */
  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    input: CreateContract,
  ): Promise<Contract> {
    this.deps.moneyGuard.checkAll({ reference: input.reference, title: input.title });
    assertOwnCompanyIsParty(caller, input);
    await assertStageAllowsKind(tx, caller.projectId, input.kind);
    const id = randomUUID();
    const reference = input.reference ?? (await this.allocateReference(tx, caller.projectId));
    await refusable(() =>
      tx.insert(contract).values({
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        kind: input.kind,
        contractForm: input.contractForm,
        pricingBasis: input.pricingBasis,
        parentContractId: input.parentContractId,
        reference,
        title: input.title,
        createdByParticipantId: caller.participantId,
      }),
    );
    // The contracting roles first: the database fixes them in the creating transaction.
    const parties = [...input.parties].sort(
      (a, b) => Number(b.role === EMPLOYER) - Number(a.role === EMPLOYER),
    );
    for (const party of parties) await this.give(tx, id, party);
    await this.deps.records.created(tx, caller, id, input.kind);
    return this.get(tx, id);
  }

  async update(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    change: UpdateContract,
    ifMatch: () => number,
  ): Promise<Contract> {
    const header = await this.writable(tx, caller, contractId);
    const expected = ifMatch();
    this.deps.moneyGuard.checkAll({ reference: change.reference, title: change.title });
    const updated = await refusable(() =>
      tx
        .update(contract)
        .set({ ...change, rowVersion: expected + 1 })
        .where(and(eq(contract.id, header.id), eq(contract.rowVersion, expected)))
        .returning({ rowVersion: contract.rowVersion }),
    );
    if (updated.length === 0) throw staleContract();
    await this.deps.records.note(tx, caller, 'contract.updated', header.id, {
      rowVersion: expected + 1,
    });
    return this.get(tx, header.id);
  }

  async addParty(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    party: ContractParty,
  ): Promise<ContractParty> {
    await this.writable(tx, caller, contractId);
    await this.give(tx, contractId, party);
    await this.deps.records.partyChanged(tx, caller, {
      contractId,
      ...party,
      change: 'added',
      rowVersion: await this.bump(tx, contractId),
    });
    return party;
  }

  async removeParty(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    party: ContractParty,
  ): Promise<void> {
    await this.writable(tx, caller, contractId);
    await refusable(() =>
      tx.execute(
        sql`select remove_contract_party(${contractId}, ${party.participantId}, ${party.role})`,
      ),
    );
    await this.deps.records.partyChanged(tx, caller, {
      contractId,
      ...party,
      change: 'removed',
      rowVersion: await this.bump(tx, contractId),
    });
  }

  /**
   * The header of a contract the caller may change: `404` when there is none, `403` unless the
   * caller is its active employer, `422` while the stage keeps its kind closed.
   */
  async writable(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<Contract> {
    const header = await this.get(tx, contractId);
    const parties = await contractParties(tx, contractId);
    const employer = parties.some(
      (party) => party.role === EMPLOYER && party.participantId === caller.participantId,
    );
    if (!employer || caller.principal.suspended === true) throw contractForbidden();
    await assertStageAllowsKind(tx, caller.projectId, header.kind);
    return header;
  }

  private async give(
    tx: TenantTransaction,
    contractId: string,
    { participantId, role }: ContractParty,
  ): Promise<void> {
    await lockAppointment(tx, participantId, 'shared');
    await refusable(() =>
      tx.execute(sql`select add_contract_party(${contractId}, ${participantId}, ${role})`),
    );
  }

  /** A change of parties changes the contract: its version moves, and the events stay ordered. */
  private async bump(tx: TenantTransaction, contractId: string): Promise<number> {
    const [row] = await tx
      .update(contract)
      .set({ rowVersion: sql`${contract.rowVersion} + 1` })
      .where(eq(contract.id, contractId))
      .returning({ rowVersion: contract.rowVersion });
    if (row === undefined) throw contractForbidden();
    return row.rowVersion;
  }

  private async allocateReference(tx: TenantTransaction, projectId: string): Promise<string> {
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId,
      series: CONTRACT_SERIES,
    });
    return formatted;
  }
}
