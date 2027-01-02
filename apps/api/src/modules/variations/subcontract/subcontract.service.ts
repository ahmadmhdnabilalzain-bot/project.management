/**
 * The register of a subcontract's variations and its sending to assessment. To anyone who is not a party of the
 * subcontract there is no contract and no record here: both are `404`.
 */
import type {
  CreateSubcontractVariation,
  EditSubcontractVariation,
  SubcontractVariation,
  SubcontractVariationDetail,
  SubcontractVariationStatus,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  contractParties,
  getContract,
  type ContractCaller,
  type ContractHeader,
} from '../../contracts/index.js';
import { isEditable } from '../domain/lifecycle.js';
import type { VariationDecisions } from '../variation.decisions.js';
import {
  delayEventRequired,
  notASubcontract,
  staleVariation,
  titleNeeded,
  variationForbidden,
  variationNotEditable,
  variationNotFound,
} from '../variation.errors.js';
import type { VariationAuditAction, VariationRecords } from '../variation.records.js';
import * as repository from './subcontract.repository.js';
import type { StoredSubcontractVariation } from './subcontract.repository.js';
import type { SubcontractRounds } from './subcontract.rounds.js';
import { toWire } from './subcontract.views.js';

const SERIES = 'SVAR';

export interface SubcontractVariationPage {
  readonly items: SubcontractVariation[];
  readonly next: InstantPosition | null;
}

export interface SubcontractDependencies {
  readonly decisions: Pick<VariationDecisions, 'require'>;
  readonly records: Pick<VariationRecords, 'note'>;
  readonly numbering: Pick<NumberingService, 'allocateContractNumber'>;
  readonly rounds: Pick<SubcontractRounds, 'start' | 'recall' | 'end' | 'assessment'>;
}

/** What the caller may do on the subcontract, and the header its number is shown beside. */
interface Opened {
  readonly employer: boolean;
  readonly contract: ContractHeader;
}

/** A record in one of these is with the main contractor's assessor. */
const IN_REVIEW: readonly string[] = ['under_assessment'];

export class SubcontractVariationService {
  constructor(private readonly deps: SubcontractDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<SubcontractVariationPage> {
    const { contract } = await this.open(tx, caller, contractId, 'variation:view');
    // One row more than the page says whether another page exists.
    const rows = await repository.listSubcontractVariationRows(tx, contractId, after, limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: shown.map(({ row }) => toWire(row, contract)),
      next:
        rows.length > limit && last !== undefined ? { at: last.position, id: last.row.id } : null,
    };
  }

  async get(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
  ): Promise<SubcontractVariationDetail> {
    const { contract } = await this.open(tx, caller, contractId, 'variation:view');
    const row = await repository.findSubcontractVariation(tx, contractId, id);
    if (row === undefined) throw variationNotFound();
    return this.detail(tx, caller, row, contract);
  }

  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    input: CreateSubcontractVariation,
  ): Promise<SubcontractVariation> {
    const { employer, contract } = await this.open(tx, caller, contractId, 'variation:create');
    if (!employer) throw variationForbidden();
    const stored = await repository.insertSubcontractVariation(tx, {
      ...input,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId,
      raisedByOrgId: caller.principal.orgId,
      raisedByParticipantId: caller.participantId,
      createdBy: caller.principal.userId,
    });
    await this.record(tx, caller, 'subcontract_variation.created', stored);
    return toWire(stored, contract);
  }

  async edit(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    patch: EditSubcontractVariation,
    ifMatch: number,
  ): Promise<SubcontractVariation> {
    const { row, contract } = await this.held(
      tx,
      caller,
      contractId,
      id,
      'variation:edit',
      ifMatch,
    );
    if (!isEditable(statusOf(row))) throw variationNotEditable();
    const next = { ...row, ...patch };
    if (!next.titleEn?.trim() && !next.titleAr?.trim()) throw titleNeeded();
    // Whoever changed it is one of its authors, and never assesses it.
    const editedBy = [...new Set([...row.editedBy, caller.principal.userId])];
    const stored = await this.save(tx, row, { ...patch, editedBy });
    await this.record(tx, caller, 'subcontract_variation.updated', stored);
    return toWire(stored, contract);
  }

  /**
   * To assessment, with its number at the first time. A claim of time is refused: the delay it
   * stands on reaches the consultant and the owner (R-SUBVAR-2), and no delay can be recorded yet.
   */
  async submit(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    ifMatch: number,
  ): Promise<SubcontractVariationDetail> {
    const { row, contract } = await this.held(
      tx,
      caller,
      contractId,
      id,
      'variation:submit',
      ifMatch,
    );
    if (!isEditable(statusOf(row))) throw variationNotEditable();
    if ((row.timeEffectDaysClaimed ?? 0) > 0) throw delayEventRequired();
    // Numbered before the audit entry, as the allocator asks.
    const ref = row.ref ?? (await this.number(tx, caller, contractId));
    const sent = await this.save(tx, row, { status: 'under_assessment', ref });
    await this.record(tx, caller, 'subcontract_variation.submitted', sent);
    const stored = await this.deps.rounds.start(tx, caller, sent);
    return this.detail(tx, caller, stored, contract);
  }

  /** Back to a draft, while nobody has decided on it. */
  async recall(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    ifMatch: number,
  ): Promise<SubcontractVariationDetail> {
    const { row, contract } = await this.held(
      tx,
      caller,
      contractId,
      id,
      'variation:submit',
      ifMatch,
    );
    if (!IN_REVIEW.includes(row.status)) throw variationNotEditable();
    await this.deps.rounds.recall(tx, caller, row);
    const stored = await this.save(tx, row, { status: 'draft' });
    await this.record(tx, caller, 'subcontract_variation.recalled', stored);
    return this.detail(tx, caller, stored, contract);
  }

  async withdraw(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    ifMatch: number,
  ): Promise<SubcontractVariation> {
    const { row, contract } = await this.held(
      tx,
      caller,
      contractId,
      id,
      'variation:edit',
      ifMatch,
    );
    await this.deps.rounds.end(tx, row);
    const stored = await this.save(tx, row, { status: 'withdrawn' });
    await this.record(tx, caller, 'subcontract_variation.withdrawn', stored);
    return toWire(stored, contract);
  }

  private async number(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<string> {
    const { formatted } = await this.deps.numbering.allocateContractNumber(tx, {
      projectId: caller.projectId,
      contractId,
      series: SERIES,
    });
    return formatted;
  }

  private async detail(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredSubcontractVariation,
    contract: ContractHeader,
  ): Promise<SubcontractVariationDetail> {
    return { ...toWire(row, contract), ...(await this.deps.rounds.assessment(tx, caller, row)) };
  }

  /**
   * `404` unless the caller is a party of the contract, then `422` unless it is a subcontract.
   * Says whether the caller is its employer, who alone writes.
   */
  private async open(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    permission: Permission,
  ): Promise<Opened> {
    await this.deps.decisions.require(tx, caller, permission);
    const contract = await getContract(tx, contractId);
    if (contract === null) throw variationNotFound();
    const parties = await contractParties(tx, contractId);
    const mine = parties.filter((party) => party.participantId === caller.participantId);
    const roles = mine.map((party) => party.role);
    if (!roles.includes('employer') && !roles.includes('contractor')) throw variationNotFound();
    if (contract.kind !== 'subcontract') throw notASubcontract();
    return { employer: roles.includes('employer'), contract };
  }

  /** The record the caller's company may move, locked, at the version it was read. */
  private async held(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    permission: Permission,
    ifMatch: number,
  ): Promise<{ row: StoredSubcontractVariation; contract: ContractHeader }> {
    const { employer, contract } = await this.open(tx, caller, contractId, permission);
    const seen = await repository.findSubcontractVariation(tx, contractId, id);
    if (seen === undefined) throw variationNotFound();
    if (!employer || seen.raisedByOrgId !== caller.principal.orgId) throw variationForbidden();
    if (seen.status === 'withdrawn' || seen.status === 'approved') throw variationNotEditable();
    const row = await repository.findSubcontractVariation(tx, contractId, id, { lock: true });
    if (row?.rowVersion !== ifMatch) throw staleVariation();
    return { row, contract };
  }

  private async save(
    tx: TenantTransaction,
    row: StoredSubcontractVariation,
    values: repository.SubcontractVariationChange,
  ): Promise<StoredSubcontractVariation> {
    const stored = await repository.updateSubcontractVariation(tx, row, values);
    if (stored === undefined) throw staleVariation();
    return stored;
  }

  /** The entry names the contract, so that a reader of the log can be held to its parties. */
  private record(
    tx: TenantTransaction,
    caller: ContractCaller,
    action: SubcontractAction,
    row: StoredSubcontractVariation,
  ): Promise<void> {
    return this.deps.records.note(tx, caller, action, row.id, {
      after: { contractId: row.contractId, status: row.status },
    });
  }
}

type SubcontractAction = Extract<VariationAuditAction, `subcontract_variation.${string}`>;

const statusOf = (row: StoredSubcontractVariation) => row.status as SubcontractVariationStatus;
