/**
 * The money wall in the application (L-086, L-090): a price and the approval policy are for the two
 * contracting parties, with `contract:view_value`. Row security says the same again. A refusal
 * reads the same whether or not anything was entered, and no read writes an amount anywhere.
 */
import type {
  ApprovalPolicy,
  ApprovalPolicyInput,
  VariationCostEntryList,
  VariationPrice,
  VariationPriceInput,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  contractParties,
  getContract,
  MONEY_SIDE_ROLES,
  type ContractCaller,
  type ContractHeader,
} from '../contracts/index.js';
import { isEditable, isPriceStated } from './domain/lifecycle.js';
import type { VariationPriceStore } from './variation-price.store.js';
import type { VariationDecisions } from './variation.decisions.js';
import {
  policyNotEntered,
  priceNotEntered,
  staleVariation,
  variationForbidden,
  variationNotEditable,
  variationNotFound,
  delegationUnavailable,
} from './variation.errors.js';
import type { VariationRecords } from './variation.records.js';
import * as repository from './variation.repository.js';
import type { StoredVariation } from './variation.repository.js';

export interface VariationMoneyDependencies {
  readonly decisions: VariationDecisions;
  readonly records: VariationRecords;
  readonly prices: VariationPriceStore;
}

/** The record a figure hangs on, as its address names it. */
export interface PriceAddress {
  readonly contractId: string;
  readonly variationId: string;
}

export class VariationMoneyService {
  constructor(private readonly deps: VariationMoneyDependencies) {}

  /**
   * Whether the caller may open the price of a variation it can see. `404` for one it cannot, and
   * for an address that names another contract.
   */
  async mayOpenPrice(
    tx: TenantTransaction,
    caller: ContractCaller,
    address: PriceAddress,
  ): Promise<boolean> {
    await this.deps.decisions.require(tx, caller, 'variation:view');
    await this.visible(tx, address);
    return this.onMoneySide(tx, caller, address.contractId);
  }

  async mayOpenPolicy(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<boolean> {
    await this.contractOf(tx, contractId);
    return this.onMoneySide(tx, caller, contractId);
  }

  /** In a transaction of its own, so that it stands although the request is then refused. */
  recordRefusal(
    tx: TenantTransaction,
    caller: ContractCaller,
    action: 'variation.price_refused' | 'approval_policy.refused',
    recordId: string,
  ): Promise<void> {
    return this.deps.records.note(tx, caller, action, recordId);
  }

  async price(
    tx: TenantTransaction,
    caller: ContractCaller,
    { variationId }: PriceAddress,
  ): Promise<VariationPrice> {
    const row = await repository.findVariation(tx, variationId);
    if (row === undefined) throw variationNotFound();
    // The working row is theirs to see only while it says what was submitted.
    if (row.raisedByOrgId !== caller.principal.orgId && !isPriceStated(row.status)) {
      return this.lastStated(tx, caller, variationId);
    }
    const stored = await this.deps.prices.find(tx, variationId);
    if (stored === undefined) throw priceNotEntered();
    await this.deps.records.note(tx, caller, 'variation.price_read', variationId);
    return {
      currency: stored.currency,
      estimatedMinor: stored.estimatedMinor === null ? null : Number(stored.estimatedMinor),
      quotedMinor: stored.quotedMinor === null ? null : Number(stored.quotedMinor),
      valuationBasis: stored.valuationBasis as VariationPrice['valuationBasis'],
      justification: stored.justification,
      rowVersion: stored.rowVersion,
    };
  }

  /**
   * What the other side was last told, from the ledger: the latest quotation submitted, or else the
   * estimate of the early warning. Never the contractor's working figures or reasons.
   */
  private async lastStated(
    tx: TenantTransaction,
    caller: ContractCaller,
    variationId: string,
  ): Promise<VariationPrice> {
    const entries = await this.deps.prices.entries(tx, variationId);
    const quotation = entries.findLast((entry) => entry.kind !== 'estimate');
    const told = quotation ?? entries.findLast((entry) => entry.kind === 'estimate');
    if (told === undefined) throw priceNotEntered();
    await this.deps.records.note(tx, caller, 'variation.price_read', variationId);
    const amount = Number(told.amountMinor);
    return {
      currency: told.currency,
      estimatedMinor: quotation === undefined ? amount : null,
      quotedMinor: quotation === undefined ? null : amount,
      valuationBasis: null,
      justification: '',
      // Nothing here is theirs to change, so there is no version to hold.
      rowVersion: 1,
    };
  }

  async entries(
    tx: TenantTransaction,
    caller: ContractCaller,
    { variationId }: PriceAddress,
  ): Promise<VariationCostEntryList> {
    const rows = await this.deps.prices.entries(tx, variationId);
    await this.deps.records.note(tx, caller, 'variation.price_read', variationId);
    return {
      items: rows.map((row) => ({
        cycleNo: row.cycleNo,
        kind: row.kind as 'estimate' | 'quotation',
        amountMinor: Number(row.amountMinor),
        currency: row.currency,
        enteredAt: row.enteredAt.toISOString(),
      })),
    };
  }

  /** The contractor, while the variation is open. Without a version no price may exist yet. */
  async setPrice(
    tx: TenantTransaction,
    caller: ContractCaller,
    address: PriceAddress,
    input: VariationPriceInput,
    ifMatch: number | undefined,
  ): Promise<VariationPrice> {
    const seen = await this.visible(tx, address);
    if (seen.raisedByOrgId !== caller.principal.orgId) throw variationForbidden();
    await this.deps.decisions.require(tx, caller, 'variation:edit');
    // Locked so that a submit cannot pass between the status and the write.
    const row = await repository.findVariation(tx, seen.id, { lock: true });
    if (row === undefined) throw variationForbidden();
    if (!isEditable(row.status as Parameters<typeof isEditable>[0])) throw variationNotEditable();
    const current = await this.deps.prices.find(tx, row.id, { lock: true });
    if (current?.rowVersion !== ifMatch) throw staleVariation();
    const rowVersion = await this.deps.prices.save(tx, caller, row, input, current);
    await this.deps.records.note(tx, caller, 'variation.price_set', row.id);
    return { ...input, rowVersion };
  }

  async policy(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<ApprovalPolicy> {
    const stored = await this.deps.prices.storedPolicy(tx, contractId);
    if (stored === undefined) throw policyNotEntered();
    const { pricingBasis } = await this.contractOf(tx, contractId);
    await this.deps.records.note(tx, caller, 'approval_policy.read', contractId);
    return {
      currency: stored.currency,
      engineerAuthorityMinor:
        stored.engineerAuthorityMinor === null ? null : Number(stored.engineerAuthorityMinor),
      ownerReservedCauses: stored.ownerReservedCauses as ApprovalPolicy['ownerReservedCauses'],
      ownerApprovalAlways: stored.ownerApprovalAlways,
      pricingBasis,
      rowVersion: stored.rowVersion,
    };
  }

  /** The employer. */
  async setPolicy(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    input: ApprovalPolicyInput,
    ifMatch: number | undefined,
  ): Promise<ApprovalPolicy> {
    const { pricingBasis } = await this.contractOf(tx, contractId);
    const parties = await contractParties(tx, contractId);
    const employer = parties.some(
      (party) => party.participantId === caller.participantId && party.role === 'employer',
    );
    if (!employer) throw variationForbidden();
    await this.deps.decisions.require(tx, caller, 'contract:edit');
    if (!input.ownerApprovalAlways) throw delegationUnavailable();
    const current = await this.deps.prices.storedPolicy(tx, contractId, { lock: true });
    if (current?.rowVersion !== ifMatch) throw staleVariation();
    const rowVersion = await this.deps.prices.savePolicy(tx, caller, contractId, input, current);
    if (rowVersion === undefined) throw staleVariation();
    await this.deps.records.note(tx, caller, 'approval_policy.set', contractId);
    return { ...input, pricingBasis, rowVersion };
  }

  /** The variation the caller is given, under the contract the address names. */
  private async visible(
    tx: TenantTransaction,
    { contractId, variationId }: PriceAddress,
  ): Promise<StoredVariation> {
    const row = await repository.findVariation(tx, variationId);
    if (row?.contractId !== contractId) throw variationNotFound();
    return row;
  }

  private async contractOf(tx: TenantTransaction, contractId: string): Promise<ContractHeader> {
    const contract = await getContract(tx, contractId);
    if (contract === null) throw variationNotFound();
    return contract;
  }

  private async onMoneySide(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<boolean> {
    const permission: Permission = 'contract:view_value';
    const parties = await contractParties(tx, contractId);
    const moneySide = parties.some(
      (party) =>
        party.participantId === caller.participantId && MONEY_SIDE_ROLES.includes(party.role),
    );
    return moneySide && this.deps.decisions.may(caller, permission);
  }
}
