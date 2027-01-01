/**
 * The register itself: headers and parties, which every participant of the project reads and the
 * employer's side writes. No amount passes through here except to the value port on creation.
 * Every method runs in the caller's scoped transaction; the permission is the route's.
 */
import {
  CONTRACT_PROBLEM_CODES,
  type Contract,
  type ContractListItem,
  type ContractParty,
  type ContractPartyChoice,
  type ContractPartyView,
  type CreateContract,
  type UpdateContract,
} from '@pm/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type { ContractCaller } from './contract-caller.js';
import type { ContractDecisions } from './contract-decisions.js';
import { allocateReference, claimReference } from './contract-reference.js';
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
import { companiesOn, partyChoices } from './contract-companies.repository.js';
import {
  contractParties,
  type ContractFilter,
  getContract,
  listContracts,
} from './contracts.repository.js';
import { contract } from './persistence/schema.js';

const EMPLOYER: ContractRole = 'employer';
const CONTRACTOR: ContractRole = 'contractor';

export interface ContractRegisterDependencies {
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly decisions: ContractDecisions;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly records: ContractRecords;
}

export interface ContractPage {
  readonly items: readonly ContractListItem[];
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

/** Refused before anything is written; the database checks the same at COMMIT. */
function assertContractingParties(input: CreateContract): void {
  const roles = new Set(input.parties.map((party) => party.role));
  if (!roles.has(EMPLOYER) || !roles.has(CONTRACTOR)) {
    throw new ContractError(
      CONTRACT_PROBLEM_CODES.contractPartiesRequired,
      422,
      'A contract needs an employer and a contractor.',
    );
  }
}

export class ContractRegisterService {
  constructor(private readonly deps: ContractRegisterDependencies) {}

  async list(
    tx: TenantTransaction,
    filter: ContractFilter & { readonly limit: number },
  ): Promise<ContractPage> {
    const rows = await listContracts(tx, { ...filter, limit: filter.limit + 1 });
    const headers = rows.slice(0, filter.limit);
    const next = rows.length > filter.limit ? (headers.at(-1)?.reference ?? null) : null;
    const parties = await companiesOn(
      tx,
      headers.map(({ id }) => id),
    );
    const items = headers.map((header) => ({ ...header, parties: parties.get(header.id) ?? [] }));
    return { items, next };
  }

  async get(tx: TenantTransaction, contractId: string): Promise<Contract> {
    const header = await getContract(tx, contractId);
    if (header === null) throw contractNotFound();
    return header;
  }

  async parties(tx: TenantTransaction, contractId: string): Promise<ContractPartyView[]> {
    await this.get(tx, contractId);
    return (await companiesOn(tx, [contractId])).get(contractId) ?? [];
  }

  /** `403` unless the caller writes contracts: the list serves the create and party forms only. */
  async partyChoices(
    tx: TenantTransaction,
    caller: ContractCaller,
  ): Promise<ContractPartyChoice[]> {
    const { decisions } = this.deps;
    if (!decisions.may(caller, 'contract:create') && !decisions.may(caller, 'contract:edit')) {
      throw decisions.refuse(caller, 'contract:create', 'NOT_PERMITTED');
    }
    return partyChoices(tx, caller.projectId);
  }

  /** Header and parties: all of the contract or none of it. The value is the money service's. */
  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    input: CreateContract,
  ): Promise<Contract> {
    this.deps.moneyGuard.checkAll({ reference: input.reference, title: input.title });
    assertContractingParties(input);
    this.assertOwnCompanyEmploys(caller, input);
    await assertStageAllowsKind(tx, caller.projectId, input.kind);
    const id = randomUUID();
    const { projectId } = caller;
    let { reference } = input;
    if (reference === undefined) {
      reference = await allocateReference(tx, this.deps.numbering, projectId);
    } else {
      await claimReference(tx, { projectId, reference, contractId: id });
    }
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
    const { reference } = change;
    if (reference !== undefined && reference.toUpperCase() !== header.reference.toUpperCase()) {
      const claim = { projectId: caller.projectId, reference, contractId: header.id };
      await claimReference(tx, claim);
    }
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

  /** Resolves to the contract's new version, which the answer carries as its ETag. */
  async addParty(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    party: ContractParty,
  ): Promise<number> {
    await this.writable(tx, caller, contractId);
    await this.give(tx, contractId, party);
    const rowVersion = await this.bump(tx, contractId);
    const change = { contractId, ...party, change: 'added' as const, rowVersion };
    await this.deps.records.partyChanged(tx, caller, change);
    return rowVersion;
  }

  async removeParty(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    party: ContractParty,
    ifMatch: () => number,
  ): Promise<number> {
    await this.writable(tx, caller, contractId);
    // The version first: it locks the row, so a concurrent change of parties waits and then fails.
    const rowVersion = await this.bump(tx, contractId, ifMatch());
    await refusable(() =>
      tx.execute(
        sql`select remove_contract_party(${contractId}, ${party.participantId}, ${party.role})`,
      ),
    );
    const change = { contractId, ...party, change: 'removed' as const, rowVersion };
    await this.deps.records.partyChanged(tx, caller, change);
    return rowVersion;
  }

  /**
   * The header of a contract the caller may change: `404` when there is none, `403` unless the
   * caller holds `contract:edit` as its active employer, `422` while the stage keeps its kind closed.
   */
  async writable(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<Contract> {
    const header = await this.get(tx, contractId);
    this.deps.decisions.require(caller, 'contract:edit', contractId);
    const parties = await contractParties(tx, contractId);
    const employer = parties.some(
      (party) => party.role === EMPLOYER && party.participantId === caller.participantId,
    );
    if (!employer || caller.principal.suspended === true) {
      const reason = employer ? 'PARTY_SUSPENDED' : 'NOT_EMPLOYER';
      throw this.deps.decisions.refuse(caller, 'contract:edit', reason, contractId);
    }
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

  /**
   * A change of parties or limits changes the contract: its version moves, and the events stay
   * ordered. With `expected` the change is made only from that version (`409` otherwise).
   */
  async bump(tx: TenantTransaction, contractId: string, expected?: number): Promise<number> {
    const [row] = await tx
      .update(contract)
      .set({ rowVersion: sql`${contract.rowVersion} + 1` })
      .where(
        and(
          eq(contract.id, contractId),
          expected === undefined ? undefined : eq(contract.rowVersion, expected),
        ),
      )
      .returning({ rowVersion: contract.rowVersion });
    if (row !== undefined) return row.rowVersion;
    throw expected === undefined ? contractForbidden() : staleContract();
  }

  /**
   * The developer side registers only contracts its own company employs under (PARTIES 6.1): a
   * delegated role beside two other companies is not enough. A contractor may also register a
   * contract for a record-only subcontractor, which the database governs.
   */
  private assertOwnCompanyEmploys(caller: ContractCaller, input: CreateContract): void {
    if (caller.principal.partyType !== 'developer') return;
    const employs = input.parties.some(
      (party) => party.role === EMPLOYER && party.participantId === caller.participantId,
    );
    if (!employs) {
      throw this.deps.decisions.refuse(caller, 'contract:create', 'NOT_EMPLOYER');
    }
  }
}
