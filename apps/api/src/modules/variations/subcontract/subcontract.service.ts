/**
 * The draft register of a subcontract's variations. To anyone who is not a party of the
 * subcontract there is no contract and no record here: both are `404`.
 */
import type {
  CreateSubcontractVariation,
  EditSubcontractVariation,
  SubcontractVariation,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { contractParties, getContract, type ContractCaller } from '../../contracts/index.js';
import type { VariationDecisions } from '../variation.decisions.js';
import {
  notASubcontract,
  staleVariation,
  titleNeeded,
  variationForbidden,
  variationNotEditable,
  variationNotFound,
} from '../variation.errors.js';
import type { VariationRecords } from '../variation.records.js';
import * as repository from './subcontract.repository.js';
import type { StoredSubcontractVariation } from './subcontract.repository.js';

export interface SubcontractVariationPage {
  readonly items: SubcontractVariation[];
  readonly next: InstantPosition | null;
}

export interface SubcontractDependencies {
  readonly decisions: Pick<VariationDecisions, 'require'>;
  readonly records: Pick<VariationRecords, 'note'>;
}

const toWire = (row: StoredSubcontractVariation): SubcontractVariation => ({
  id: row.id,
  contractId: row.contractId,
  titleEn: row.titleEn,
  titleAr: row.titleAr,
  description: row.description,
  lang: row.lang as SubcontractVariation['lang'],
  origin: row.origin as SubcontractVariation['origin'],
  cause: row.cause as SubcontractVariation['cause'],
  status: row.status as SubcontractVariation['status'],
  timeEffectDaysClaimed: row.timeEffectDaysClaimed,
  createdAt: row.createdAt.toISOString(),
  rowVersion: row.rowVersion,
});

export class SubcontractVariationService {
  constructor(private readonly deps: SubcontractDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<SubcontractVariationPage> {
    await this.open(tx, caller, contractId, 'variation:view');
    // One row more than the page says whether another page exists.
    const rows = await repository.listSubcontractVariationRows(tx, contractId, after, limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: shown.map(({ row }) => toWire(row)),
      next:
        rows.length > limit && last !== undefined ? { at: last.position, id: last.row.id } : null,
    };
  }

  async get(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
  ): Promise<SubcontractVariation> {
    await this.open(tx, caller, contractId, 'variation:view');
    const row = await repository.findSubcontractVariation(tx, contractId, id);
    if (row === undefined) throw variationNotFound();
    return toWire(row);
  }

  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    input: CreateSubcontractVariation,
  ): Promise<SubcontractVariation> {
    const employer = await this.open(tx, caller, contractId, 'variation:create');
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
    return toWire(stored);
  }

  async edit(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    patch: EditSubcontractVariation,
    ifMatch: number,
  ): Promise<SubcontractVariation> {
    const row = await this.draft(tx, caller, contractId, id, ifMatch);
    const next = { ...row, ...patch };
    if (!next.titleEn?.trim() && !next.titleAr?.trim()) throw titleNeeded();
    return this.save(tx, caller, row, patch, 'subcontract_variation.updated');
  }

  async withdraw(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    ifMatch: number,
  ): Promise<SubcontractVariation> {
    const row = await this.draft(tx, caller, contractId, id, ifMatch);
    return this.save(tx, caller, row, { status: 'withdrawn' }, 'subcontract_variation.withdrawn');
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
  ): Promise<boolean> {
    await this.deps.decisions.require(tx, caller, permission);
    const contract = await getContract(tx, contractId);
    if (contract === null) throw variationNotFound();
    const parties = await contractParties(tx, contractId);
    const mine = parties.filter((party) => party.participantId === caller.participantId);
    const roles = mine.map((party) => party.role);
    if (!roles.includes('employer') && !roles.includes('contractor')) throw variationNotFound();
    if (contract.kind !== 'subcontract') throw notASubcontract();
    return roles.includes('employer');
  }

  /** The draft the caller may change, locked, at the version it was read. */
  private async draft(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    id: string,
    ifMatch: number,
  ): Promise<StoredSubcontractVariation> {
    const employer = await this.open(tx, caller, contractId, 'variation:edit');
    const seen = await repository.findSubcontractVariation(tx, contractId, id);
    if (seen === undefined) throw variationNotFound();
    if (!employer || seen.raisedByOrgId !== caller.principal.orgId) throw variationForbidden();
    if (seen.status !== 'draft') throw variationNotEditable();
    const row = await repository.findSubcontractVariation(tx, contractId, id, { lock: true });
    if (row?.rowVersion !== ifMatch) throw staleVariation();
    return row;
  }

  private async save(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredSubcontractVariation,
    values: repository.SubcontractVariationChange,
    action: 'subcontract_variation.updated' | 'subcontract_variation.withdrawn',
  ): Promise<SubcontractVariation> {
    const stored = await repository.updateSubcontractVariation(tx, row.id, values);
    if (stored === undefined) throw variationForbidden();
    await this.record(tx, caller, action, stored);
    return toWire(stored);
  }

  /** The entry names the contract, so that a reader of the log can be held to its parties. */
  private record(
    tx: TenantTransaction,
    caller: ContractCaller,
    action:
      | 'subcontract_variation.created'
      | 'subcontract_variation.updated'
      | 'subcontract_variation.withdrawn',
    row: StoredSubcontractVariation,
  ): Promise<void> {
    return this.deps.records.note(tx, caller, action, row.id, {
      after: { contractId: row.contractId, status: row.status },
    });
  }
}
