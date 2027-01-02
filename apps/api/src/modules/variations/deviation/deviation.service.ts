/**
 * The deviation register: raising, changing, withdrawing and marking a duplicate. Every write takes
 * the row's lock and the caller's version. Assessment and approval are not here yet.
 */
import type {
  CreateDeviation,
  Deviation,
  DeviationDetail,
  DeviationReason,
  DeviationRegisterAction,
  EditDeviation,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import {
  contractParties,
  contractsOfParticipant,
  getContract,
  type ContractCaller,
} from '../../contracts/index.js';
import type { VariationDecisions } from '../variation.decisions.js';
import {
  contractKindNotSupported,
  staleVariation,
  unknownLocation,
  variationForbidden,
} from '../variation.errors.js';
import type { VariationRecords } from '../variation.records.js';
import { locationExists } from '../variation.repository.js';
import {
  deviationAlreadyDecided,
  deviationLocationRequired,
  deviationNotFound,
} from './deviation.errors.js';
import * as repository from './deviation.repository.js';
import type { StoredDeviation } from './deviation.repository.js';
import { toDeviation, toDeviationDetail } from './deviation.views.js';
import { deviationActionsOf } from './domain/lifecycle.js';
import { raisableKinds } from './domain/raisable.js';

export interface DeviationServiceDependencies {
  readonly decisions: VariationDecisions;
  readonly records: VariationRecords;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
}

const PERMISSION_OF: Readonly<Record<DeviationRegisterAction, Permission>> = {
  edit: 'deviation:edit',
  withdraw: 'deviation:edit',
  supersede: 'deviation:review',
};
const REGISTER_ACTIONS = Object.keys(PERMISSION_OF) as DeviationRegisterAction[];

export interface DeviationPage {
  readonly items: Deviation[];
  readonly next: InstantPosition | null;
}

export class DeviationService {
  constructor(private readonly deps: DeviationServiceDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: ContractCaller,
    filter: repository.DeviationFilter,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<DeviationPage> {
    await this.deps.decisions.require(tx, caller, 'deviation:view');
    // One row more than the page says whether another page exists.
    const whole = await this.wholeFor(tx, caller);
    const rows = await repository.listDeviationRows(tx, filter, after, limit + 1, whole);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: shown.map(({ row }) => toDeviation(row, seesWhole(whole, row))),
      next:
        rows.length > limit && last !== undefined ? { at: last.position, id: last.row.id } : null,
    };
  }

  async get(tx: TenantTransaction, caller: ContractCaller, id: string): Promise<DeviationDetail> {
    await this.deps.decisions.require(tx, caller, 'deviation:view');
    const row = await repository.findDeviation(tx, id);
    if (row === undefined) throw deviationNotFound();
    return this.detail(tx, caller, row);
  }

  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    input: CreateDeviation,
  ): Promise<DeviationDetail> {
    await this.deps.decisions.require(tx, caller, 'deviation:create');
    const { principal, projectId, participantId } = caller;
    if (!raisableKinds(principal).includes(input.sourceKind)) throw variationForbidden();
    if (input.sourceKind === 'sample_mismatch' && input.locationNodeId === null) {
      throw deviationLocationRequired();
    }
    this.guardText(input);
    await this.assertLocation(tx, caller, input.locationNodeId);
    const contract = await getContract(tx, input.contractId);
    if (contract?.projectId !== projectId) throw deviationNotFound();
    if (contract.kind !== 'main') throw contractKindNotSupported();
    await this.assertParty(tx, caller, input);
    const row = await repository.insertDeviation(tx, {
      ...input,
      tenantId: principal.tenantId,
      projectId,
      raisedByOrgId: principal.orgId,
      raisedByParticipantId: participantId,
      createdBy: principal.userId,
    });
    await this.deps.records.note(tx, caller, 'deviation.raised', row.id);
    return this.detail(tx, caller, row);
  }

  async edit(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    patch: EditDeviation,
    ifMatch: number,
  ): Promise<DeviationDetail> {
    const row = await this.lock(tx, caller, id, 'edit', ifMatch);
    this.guardText(patch);
    await this.assertLocation(tx, caller, patch.locationNodeId);
    const place = patch.locationNodeId === undefined ? row.locationNodeId : patch.locationNodeId;
    if (row.sourceKind === 'sample_mismatch' && place === null) throw deviationLocationRequired();
    const given = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    );
    const stored = await repository.updateDeviation(tx, id, given);
    await this.deps.records.note(tx, caller, 'deviation.updated', id);
    return this.detail(tx, caller, stored);
  }

  withdraw(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    body: DeviationReason,
    ifMatch: number,
  ): Promise<DeviationDetail> {
    return this.end(tx, caller, id, 'withdraw', body, ifMatch);
  }

  supersede(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    body: DeviationReason,
    ifMatch: number,
  ): Promise<DeviationDetail> {
    return this.end(tx, caller, id, 'supersede', body, ifMatch);
  }

  private async end(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    action: 'withdraw' | 'supersede',
    { reason }: DeviationReason,
    ifMatch: number,
  ): Promise<DeviationDetail> {
    await this.lock(tx, caller, id, action, ifMatch);
    this.deps.moneyGuard.checkAll({ reason });
    const status = action === 'withdraw' ? 'withdrawn' : 'superseded';
    const stored = await repository.updateDeviation(tx, id, { status, endReason: reason });
    await this.deps.records.note(tx, caller, `deviation.${status}`, id);
    return this.detail(tx, caller, stored);
  }

  /** `404` unless visible, `403` unless the role and the company allow the step. */
  private async lock(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    action: DeviationRegisterAction,
    ifMatch: number,
  ): Promise<StoredDeviation> {
    await this.deps.decisions.require(tx, caller, 'deviation:view');
    const seen = await repository.findDeviation(tx, id);
    if (seen === undefined) throw deviationNotFound();
    if (!this.mayTake(caller, seen, action)) throw variationForbidden();
    await this.deps.decisions.require(tx, caller, PERMISSION_OF[action]);
    const locked = await repository.findDeviation(tx, id, { lock: true });
    // Row security lets only the raiser and the main contract's parties lock.
    if (locked === undefined) throw variationForbidden();
    if (locked.rowVersion !== ifMatch) throw staleVariation();
    const status = locked.status as Deviation['status'];
    if (!deviationActionsOf(status).includes(action)) throw deviationAlreadyDecided();
    return locked;
  }

  /** The raiser changes and withdraws its finding; a consultant marks another's as a duplicate. */
  private mayTake(
    { principal }: ContractCaller,
    row: StoredDeviation,
    action: DeviationRegisterAction,
  ): boolean {
    if (action === 'supersede') return principal.partyType === 'consultant';
    return row.raisedByOrgId === principal.orgId;
  }

  /** Only a party of the contract raises against it, a mismatch with a sample aside. */
  private async assertParty(
    tx: TenantTransaction,
    { participantId }: ContractCaller,
    { contractId, sourceKind }: CreateDeviation,
  ): Promise<void> {
    if (sourceKind === 'sample_mismatch') return;
    const parties = await contractParties(tx, contractId);
    if (!parties.some((party) => party.participantId === participantId)) throw variationForbidden();
  }

  private async assertLocation(
    tx: TenantTransaction,
    { projectId }: ContractCaller,
    locationNodeId: string | null | undefined,
  ): Promise<void> {
    if (locationNodeId == null) return;
    if (!(await locationExists(tx, projectId, locationNodeId))) throw unknownLocation();
  }

  /** The register is read by every party, so no price may be written in its words. */
  private guardText(text: EditDeviation): void {
    const { titleEn, titleAr, description, specSectionRef, disciplineCode } = text;
    this.deps.moneyGuard.checkAll({
      titleEn,
      titleAr,
      description,
      specSectionRef,
      disciplineCode,
    });
  }

  /**
   * The contracts whose findings the caller is shown whole: all (`undefined`) for the client side
   * and the consultants, and for anyone else those it is a party of.
   */
  private async wholeFor(
    tx: TenantTransaction,
    { principal, participantId }: ContractCaller,
  ): Promise<readonly string[] | undefined> {
    if (principal.partyType === 'developer' || principal.partyType === 'consultant') {
      return undefined;
    }
    return contractsOfParticipant(tx, participantId);
  }

  private async detail(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredDeviation,
  ): Promise<DeviationDetail> {
    const whole = seesWhole(await this.wholeFor(tx, caller), row);
    const allowed = deviationActionsOf(row.status as Deviation['status']);
    return toDeviationDetail(
      row,
      REGISTER_ACTIONS.filter(
        (action) =>
          allowed.includes(action) &&
          this.mayTake(caller, row, action) &&
          this.deps.decisions.may(caller, PERMISSION_OF[action]),
      ),
      whole,
    );
  }
}

const seesWhole = (whole: readonly string[] | undefined, row: StoredDeviation): boolean =>
  whole === undefined || whole.includes(row.contractId);
