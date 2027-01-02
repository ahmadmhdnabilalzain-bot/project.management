/**
 * The money wall of a deviation (L-086, L-090): the cost effect is for the two contracting parties
 * of the main contract, with `contract:view_value`. Row security says the same again.
 */
import type { DeviationCost, DeviationCostInput } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { contractParties, MONEY_SIDE_ROLES, type ContractCaller } from '../../contracts/index.js';
import type { VariationDecisions } from '../variation.decisions.js';
import { staleVariation, variationForbidden } from '../variation.errors.js';
import type { VariationRecords } from '../variation.records.js';
import type { DeviationAssessmentService } from './deviation-assessment.service.js';
import { costNotEntered, deviationAlreadyDecided, deviationNotFound } from './deviation.errors.js';
import * as repository from './deviation.repository.js';
import type { StoredDeviation, StoredDeviationCost } from './deviation.repository.js';

export interface DeviationCostDependencies {
  readonly decisions: VariationDecisions;
  readonly records: VariationRecords;
  readonly assessment: Pick<DeviationAssessmentService, 'restartChain'>;
}

export interface CostAddress {
  readonly contractId: string;
  readonly deviationId: string;
}

export class DeviationCostService {
  constructor(private readonly deps: DeviationCostDependencies) {}

  /**
   * Whether the caller may open the cost of a deviation it can see. `404` for one it cannot, and
   * for an address that names another contract.
   */
  async mayOpen(
    tx: TenantTransaction,
    caller: ContractCaller,
    address: CostAddress,
  ): Promise<boolean> {
    await this.deps.decisions.require(tx, caller, 'deviation:view');
    await this.visible(tx, address);
    if (!this.deps.decisions.may(caller, 'contract:view_value')) return false;
    const parties = await contractParties(tx, address.contractId);
    return parties.some(
      (party) =>
        party.participantId === caller.participantId && MONEY_SIDE_ROLES.includes(party.role),
    );
  }

  /** In a transaction of its own, so that it stands although the request is then refused. */
  recordRefusal(tx: TenantTransaction, caller: ContractCaller, deviationId: string): Promise<void> {
    return this.deps.records.note(tx, caller, 'deviation.cost_refused', deviationId);
  }

  async read(
    tx: TenantTransaction,
    caller: ContractCaller,
    { deviationId }: CostAddress,
  ): Promise<DeviationCost> {
    const stored = await repository.findCost(tx, deviationId);
    if (stored === undefined) throw costNotEntered();
    await this.deps.records.note(tx, caller, 'deviation.cost_read', deviationId);
    return toCost(stored);
  }

  /**
   * The contractor of the contract states it, while the deviation is `raised` or being assessed.
   * A first cost takes a deviation under assessment to the owner, so its chain starts again.
   */
  async put(
    tx: TenantTransaction,
    caller: ContractCaller,
    address: CostAddress,
    input: DeviationCostInput,
    ifMatch: number | undefined,
  ): Promise<DeviationCost> {
    await this.visible(tx, address);
    await this.deps.decisions.require(tx, caller, 'deviation:edit');
    const parties = await contractParties(tx, address.contractId);
    const contractor = parties.some(
      (party) => party.participantId === caller.participantId && party.role === 'contractor',
    );
    if (!contractor) throw variationForbidden();
    // Locked, so that a decision and a first cost are never taken side by side.
    const row = await this.visible(tx, address, { lock: true });
    if (row.status !== 'raised' && row.status !== 'under_assessment') {
      throw deviationAlreadyDecided();
    }
    const stored =
      ifMatch === undefined
        ? await repository.insertCost(tx, caller, row, input)
        : await repository.updateCost(tx, caller, row.id, input, ifMatch);
    // Without a version a row must not exist yet; with one it must not have moved on.
    if (stored === undefined) throw staleVariation();
    await this.deps.records.note(tx, caller, 'deviation.cost_set', row.id);
    if (row.status === 'under_assessment' && row.ownerApprovalRequired !== true) {
      await this.deps.assessment.restartChain(tx, caller, row.id);
    }
    return toCost(stored);
  }

  private async visible(
    tx: TenantTransaction,
    { contractId, deviationId }: CostAddress,
    options?: { readonly lock: boolean },
  ): Promise<StoredDeviation> {
    const row = await repository.findDeviation(tx, deviationId, options);
    if (row?.contractId !== contractId) throw deviationNotFound();
    return row;
  }
}

const toCost = (row: StoredDeviationCost): DeviationCost => ({
  currency: row.currency,
  costImpactMinor: Number(row.costImpactMinor),
  contractorShareMinor: row.contractorShareMinor === null ? null : Number(row.contractorShareMinor),
  notes: row.notes,
  rowVersion: row.rowVersion,
});
