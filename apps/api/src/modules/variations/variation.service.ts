/**
 * The register: drafting, changing, serving the early warning, submitting and withdrawing. Every
 * write takes the row's lock and the caller's version. Approval is the engine's and comes with
 * M13-2a.
 */
import type {
  CreateVariation,
  EditVariation,
  ServeEarlyWarning,
  VariationAction,
  VariationDetail,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import {
  contractParties,
  getContract,
  type ContractCaller,
  type ContractHeader,
} from '../contracts/index.js';
import { isEditable, isProposalComplete, actionsOf } from './domain/lifecycle.js';
import { ownerRequired } from './domain/owner-rule.js';
import type { VariationPriceStore } from './variation-price.store.js';
import type { VariationDecisions } from './variation.decisions.js';
import {
  contractKindNotSupported,
  proposalIncomplete,
  staleVariation,
  variationAlreadyDecided,
  variationForbidden,
  variationNotEditable,
  variationNotFound,
} from './variation.errors.js';
import type { VariationRecords } from './variation.records.js';
import * as repository from './variation.repository.js';
import type { StoredVariation } from './variation.repository.js';
import { toVariationDetail } from './variation.views.js';

export interface VariationServiceDependencies {
  readonly decisions: VariationDecisions;
  readonly records: VariationRecords;
  readonly prices: VariationPriceStore;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

const SERIES = 'VAR';

const PERMISSION_OF: Readonly<Record<VariationAction, Permission>> = {
  edit: 'variation:edit',
  serve_early_warning: 'variation:edit',
  submit: 'variation:submit',
  withdraw: 'variation:edit',
};

export class VariationService {
  constructor(private readonly deps: VariationServiceDependencies) {}

  /** `404` for a row the caller's company is not given. */
  async get(tx: TenantTransaction, caller: ContractCaller, id: string): Promise<VariationDetail> {
    await this.deps.decisions.require(tx, caller, 'variation:view');
    const row = await repository.findVariation(tx, id);
    if (row === undefined) throw variationNotFound();
    return this.detail(caller, row);
  }

  /** The contractor of a main contract drafts: its own company's row, private until shared. */
  async create(
    tx: TenantTransaction,
    caller: ContractCaller,
    input: CreateVariation,
  ): Promise<VariationDetail> {
    await this.deps.decisions.require(tx, caller, 'variation:create');
    this.guardText(input);
    const contract = await this.mainContractOf(tx, caller, input.contractId);
    const { principal, projectId, participantId } = caller;
    const row = await repository.insertVariation(tx, {
      ...input,
      contractId: contract.id,
      tenantId: principal.tenantId,
      projectId,
      origin: 'contractor_request',
      raisedByOrgId: principal.orgId,
      raisedByParticipantId: participantId,
      createdBy: principal.userId,
    });
    await this.deps.records.changed(tx, caller, 'variation.created', row);
    return this.detail(caller, row);
  }

  async edit(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    patch: EditVariation,
    ifMatch: number,
  ): Promise<VariationDetail> {
    const row = await this.lockOwn(tx, caller, id, 'edit');
    if (!isEditable(statusOf(row))) throw variationNotEditable();
    assertVersion(row, ifMatch);
    this.guardText(patch);
    const stored = await repository.updateVariation(tx, id, given(patch));
    await this.deps.records.changed(tx, caller, 'variation.updated', stored);
    return this.detail(caller, stored);
  }

  /** From here every party of the project reads the row. */
  async serveEarlyWarning(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    input: ServeEarlyWarning,
    ifMatch: number,
  ): Promise<VariationDetail> {
    const row = await this.step(tx, caller, id, 'serve_early_warning', ifMatch);
    // The other side keeps this figure until the submission, whatever the draft price becomes.
    const price = row.hasCost ? await this.deps.prices.find(tx, id) : undefined;
    if (price?.estimatedMinor != null) {
      const { estimatedMinor: amountMinor, currency } = price;
      await this.deps.prices.appendEntry(tx, caller, row, {
        kind: 'estimate',
        amountMinor,
        currency,
      });
    }
    const stored = await repository.updateVariation(tx, id, {
      status: 'notified',
      awarenessDate: input.awarenessDate,
      earlyWarningServedOn: input.servedOn,
      earlyWarningServedTo: input.servedTo,
      sharedAt: row.sharedAt ?? this.deps.clock.now(),
    });
    await this.deps.records.changed(tx, caller, 'variation.early_warning', stored);
    return this.detail(caller, stored);
  }

  /**
   * Numbers the variation, keeps the quotation in the ledger and fixes whether the owner must
   * approve. The price is written first: the ledger takes entries only while the row is open.
   */
  async submit(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    ifMatch: number,
  ): Promise<VariationDetail> {
    const row = await this.step(tx, caller, id, 'submit', ifMatch);
    const price = row.hasCost ? await this.deps.prices.find(tx, id) : undefined;
    const complete = isProposalComplete({
      hasCost: row.hasCost,
      quoted: price?.quotedMinor != null,
      valuationBasis: price?.valuationBasis ?? null,
      timeEffectDaysClaimed: row.timeEffectDaysClaimed,
      affectsCompletion: row.affectsCompletion,
    });
    // A `hasCost` row whose price the caller cannot read is incomplete too: fail closed.
    if (!complete) throw proposalIncomplete();

    const contract = await this.contractOf(tx, row.contractId);
    const quoted =
      price?.quotedMinor == null
        ? null
        : { amountMinor: price.quotedMinor, currency: price.currency };
    const ownerApprovalRequired = ownerRequired({
      policy: await this.deps.prices.policy(tx, row.contractId),
      cause: row.cause as CreateVariation['cause'],
      pricingBasis: contract.pricingBasis,
      hasCost: row.hasCost,
      price: quoted,
    });
    if (quoted !== null) {
      await this.deps.prices.appendEntry(tx, caller, row, { kind: 'quotation', ...quoted });
    }
    // Numbered before the audit entry, as the allocator asks.
    const ref =
      row.ref ??
      (
        await this.deps.numbering.allocateNumber(tx, {
          projectId: caller.projectId,
          series: SERIES,
        })
      ).formatted;
    const now = this.deps.clock.now();
    const stored = await repository.updateVariation(tx, id, {
      status: 'proposal_submitted',
      ref,
      ownerApprovalRequired,
      sharedAt: row.sharedAt ?? now,
      submittedAt: now,
    });
    await this.deps.records.changed(tx, caller, 'variation.submitted', stored);
    return this.detail(caller, stored);
  }

  async withdraw(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    ifMatch: number,
  ): Promise<VariationDetail> {
    await this.step(tx, caller, id, 'withdraw', ifMatch);
    const stored = await repository.updateVariation(tx, id, { status: 'withdrawn' });
    await this.deps.records.changed(tx, caller, 'variation.withdrawn', stored);
    return this.detail(caller, stored);
  }

  /** `404` unless visible, `403` unless the caller's company raised it and the role allows. */
  private async lockOwn(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    action: VariationAction,
  ): Promise<StoredVariation> {
    await this.deps.decisions.require(tx, caller, 'variation:view');
    const seen = await repository.findVariation(tx, id);
    if (seen === undefined) throw variationNotFound();
    if (seen.raisedByOrgId !== caller.principal.orgId) throw variationForbidden();
    await this.deps.decisions.require(tx, caller, PERMISSION_OF[action]);
    const locked = await repository.findVariation(tx, id, { lock: true });
    // The policy lets only the contracting contractor lock: anyone else of the company is refused.
    if (locked === undefined) throw variationForbidden();
    return locked;
  }

  private async step(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    action: VariationAction,
    ifMatch: number,
  ): Promise<StoredVariation> {
    const row = await this.lockOwn(tx, caller, id, action);
    assertVersion(row, ifMatch);
    if (!actionsOf(statusOf(row)).includes(action)) throw variationAlreadyDecided();
    return row;
  }

  private async contractOf(tx: TenantTransaction, contractId: string): Promise<ContractHeader> {
    const contract = await getContract(tx, contractId);
    if (contract === null) throw variationNotFound();
    return contract;
  }

  /** `403` unless the caller's company is the contractor of this main contract. */
  private async mainContractOf(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
  ): Promise<ContractHeader> {
    const contract = await this.contractOf(tx, contractId);
    const parties = await contractParties(tx, contractId);
    const contractor = parties.some(
      (party) => party.participantId === caller.participantId && party.role === 'contractor',
    );
    if (!contractor) throw variationForbidden();
    if (contract.kind !== 'main') throw contractKindNotSupported();
    return contract;
  }

  /** The register is read by every party, so no price may be written in its words. */
  private guardText(text: {
    readonly titleEn?: string | null | undefined;
    readonly titleAr?: string | null | undefined;
    readonly description?: string | undefined;
  }): void {
    const { titleEn, titleAr, description } = text;
    this.deps.moneyGuard.checkAll({ titleEn, titleAr, description });
  }

  private detail(caller: ContractCaller, row: StoredVariation): VariationDetail {
    const own = row.raisedByOrgId === caller.principal.orgId;
    return toVariationDetail(
      row,
      (action) => own && this.deps.decisions.may(caller, PERMISSION_OF[action]),
    );
  }
}

/** The fields the request names: an absent one stays as it is. */
const given = (patch: EditVariation): repository.VariationChange =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));

const statusOf = (row: StoredVariation) => row.status as VariationDetail['status'];

function assertVersion(row: StoredVariation, ifMatch: number): void {
  if (row.rowVersion !== ifMatch) throw staleVariation();
}
