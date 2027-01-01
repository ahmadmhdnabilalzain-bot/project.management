/**
 * The cost of a report (G-24, design 04 §3.3). Only this file reads or writes the amount. It goes
 * to the contract's own row, never to the report, an event or the audit log. Both ways of deciding
 * lock the report first, then the cost row.
 */
import type { NcrCost, NcrCostRequest, NcrNoContractDecisionRequest } from '@pm/contracts';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { referenceInvalid } from '../inspections/inspection.errors.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { NcrCostRepository } from './ncr-cost.repository.js';
import { newTraceSalt, tracedDecision } from './ncr-cost.trace.js';
import { mayOnNcr } from './ncr.access.js';
import type { NcrChange, NcrWrites } from './ncr.changes.js';
import {
  ncrContractAmbiguous,
  ncrCostNotFound,
  ncrForbidden,
  ncrHasContract,
  ncrHasNoContract,
  ncrNotIssued,
  ncrNotOpen,
} from './ncr.errors.js';
import type { NcrReads } from './ncr.read.js';
import type { NcrChanges, StoredNcr } from './ncr.repository.js';

const FINISHED: ReadonlySet<string> = new Set(['closed', 'effectiveness_checked', 'void']);

/** The decision taken without a contract, if this one replaces it. It is no amount. */
const noContractDecisionOf = (ncr: StoredNcr) =>
  ncr.noContractBasis === null ? undefined : { basis: ncr.noContractBasis };

/** A caller with the seat the database reads the contract by. */
export type SeatedCaller = Caller & { readonly participantId: string };

export interface NcrCostDependencies {
  readonly costs: NcrCostRepository;
  readonly reads: Pick<NcrReads, 'visible'>;
  readonly writes: Pick<NcrWrites, 'touch' | 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

export class NcrCostService {
  constructor(private readonly deps: NcrCostDependencies) {}

  /** The decision, to the two companies of its contract. Everything else is one `404`. */
  async read(tx: TenantTransaction, caller: Caller, ncrId: string): Promise<NcrCost> {
    const ncr = await this.deps.reads.visible(tx, caller, ncrId);
    const { principal, projectId } = caller;
    const cost = mayOnNcr(principal, projectId, 'ncr:view_cost', ncr)
      ? await this.deps.costs.find(tx, ncr.id)
      : null;
    if (cost === null) throw ncrCostNotFound();
    return {
      contractId: cost.contractId,
      decision: cost.decision as NcrCost['decision'],
      noChargeBasis: cost.noChargeBasis as NcrCost['noChargeBasis'],
      reason: cost.reason,
      estimatedCostMinor: cost.estimatedCostMinor === null ? null : Number(cost.estimatedCostMinor),
      currency: cost.currency,
      decidedAt: cost.decidedAt.toISOString(),
    };
  }

  /** The employer of the responsible company's contract records the estimate, or no charge. */
  async decide(
    tx: TenantTransaction,
    change: NcrChange & { readonly caller: SeatedCaller },
    input: NcrCostRequest,
  ): Promise<void> {
    const ncr = await this.open(tx, change);
    const { caller } = change;
    const contract = await this.contractOf(tx, caller, ncr, input.contractId);
    const at = this.deps.clock.now();
    const estimate = input.decision === 'estimated' ? input : null;
    // Read under the caller's own seat: the employer of the contract sees its row.
    const earlier = await this.deps.costs.find(tx, ncr.id);
    const decided = {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      ncrId: ncr.id,
      contractId: contract,
      decision: input.decision,
      noChargeBasis: input.decision === 'none_required' ? input.basis : null,
      reason: input.reason,
      estimatedCostMinor: estimate === null ? null : BigInt(estimate.estimatedCostMinor),
      currency: estimate?.currency ?? null,
      traceSalt: earlier?.traceSalt ?? newTraceSalt(),
      decidedBy: caller.principal.userId,
      decidedAt: at,
    };
    await this.deps.costs.save(tx, decided);
    await this.settle(tx, caller, ncr, 'contract', {
      hasCost: estimate !== null,
      noContractBasis: null,
      noContractReason: null,
    });
    await this.deps.writes.record(
      tx,
      caller,
      ncr.id,
      earlier ? 'ncr.cost_changed' : 'ncr.cost_decision_recorded',
      tracedDecision(decided),
      earlier ? tracedDecision(earlier) : noContractDecisionOf(ncr),
    );
  }

  /** For a subcontractor with no subcontract on file: whoever appointed it decides. */
  async decideWithoutContract(
    tx: TenantTransaction,
    change: NcrChange & { readonly caller: SeatedCaller },
    input: NcrNoContractDecisionRequest,
  ): Promise<void> {
    const ncr = await this.open(tx, change);
    const { caller } = change;
    const { principal, projectId, participantId } = caller;
    const { costs } = this.deps;
    const contracts = await costs.performedBy(tx, projectId, ncr.responsibleOrgId, participantId);
    if (contracts.length > 0) throw ncrHasContract();
    const types = await costs.partyTypes(tx, projectId, ncr.responsibleOrgId);
    // The developer appoints a nominated subcontractor; the contractor that answers, a domestic one.
    const isAppointer = types.includes('nominated_subcontractor')
      ? principal.partyType === 'developer'
      : types.includes('domestic_subcontractor') && principal.orgId === ncr.respondingOrgId;
    if (!isAppointer) throw ncrForbidden();
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    await this.settle(tx, caller, ncr, 'no_contract', {
      hasCost: false,
      noContractBasis: input.basis,
      noContractReason: input.reason,
    });
    await this.deps.writes.record(
      tx,
      caller,
      ncr.id,
      'ncr.no_contract_decision_recorded',
      { basis: input.basis },
      noContractDecisionOf(ncr),
    );
  }

  /** The report, locked, while its cost is still open to a decision by this caller. */
  private async open(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: NcrChange,
  ): Promise<StoredNcr> {
    const ncr = await this.deps.reads.visible(tx, caller, id, { lock: true });
    const { principal, projectId } = caller;
    // Nobody prices their own report (R-54, RULINGS §9).
    const isAllowed =
      mayOnNcr(principal, projectId, 'ncr:decide_cost', ncr) && ncr.raisedBy !== principal.userId;
    if (!isAllowed) throw ncrForbidden();
    assertRowVersionMatches(expectedRowVersion, ncr.rowVersion);
    if (ncr.status === 'draft') throw ncrNotIssued();
    if (FINISHED.has(ncr.status)) throw ncrNotOpen();
    if (ncr.costState !== 'pending_decision' && ncr.costState !== 'decided') {
      throw ncrHasNoContract();
    }
    return ncr;
  }

  /** The contract the cost goes on: the one already used, else the caller's one with them. */
  private async contractOf(
    tx: TenantTransaction,
    { projectId, participantId }: SeatedCaller,
    ncr: StoredNcr,
    named: string | undefined,
  ): Promise<string> {
    const { costs } = this.deps;
    const all = await costs.performedBy(tx, projectId, ncr.responsibleOrgId, participantId);
    if (all.length === 0) throw ncrHasNoContract();
    const mine = all.filter((one) => one.isCallersToDecide).map((one) => one.contractId);
    if (mine.length === 0) throw ncrForbidden();
    let used = named;
    if (ncr.costState === 'decided' && ncr.noContractBasis === null) {
      // A decision on another employer's contract is not this caller's to replace.
      const stored = await costs.find(tx, ncr.id);
      if (stored === null) throw ncrForbidden();
      if (named !== undefined && named !== stored.contractId) throw referenceInvalid('contractId');
      used = stored.contractId;
    }
    if (used === undefined) {
      const [only, ...more] = mine;
      if (only === undefined || more.length > 0) throw ncrContractAmbiguous();
      return only;
    }
    if (!mine.includes(used)) throw referenceInvalid('contractId');
    return used;
  }

  private async settle(
    tx: TenantTransaction,
    caller: Caller,
    ncr: StoredNcr,
    path: 'contract' | 'no_contract',
    changes: NcrChanges,
  ): Promise<void> {
    const at = this.deps.clock.now();
    await this.deps.costs.addDecider(tx, {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      ncrId: ncr.id,
      userId: caller.principal.userId,
      path,
      decidedAt: at,
    });
    await this.deps.writes.touch(tx, caller, ncr.id, {
      ...changes,
      costState: 'decided',
      costDecidedBy: caller.principal.userId,
      costDecidedAt: at,
    });
  }
}
