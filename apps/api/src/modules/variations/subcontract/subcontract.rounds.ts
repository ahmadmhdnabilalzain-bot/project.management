/** The rounds of a subcontract variation through the engine. */
import type { SubcontractVariationDetail } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import {
  actorOf,
  endRound,
  openRound,
  openStepOf,
  type RoundEngine,
} from '../approval/engine-rounds.js';
import { variationForbidden } from '../variation.errors.js';
import {
  ensureSubcontractVariationChain,
  SUBCONTRACT_VARIATION_RECORD_TYPE,
  SUBCONTRACT_VARIATION_TEMPLATE_KEY,
} from './subcontract.chain.js';
import * as repository from './subcontract.repository.js';
import type { StoredSubcontractVariation } from './subcontract.repository.js';

export class SubcontractRounds {
  constructor(private readonly engine: RoundEngine) {}

  /** Answers the row as the opened step left it. */
  async start(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredSubcontractVariation,
  ): Promise<StoredSubcontractVariation> {
    const instanceId = await openRound(
      this.engine,
      tx,
      {
        record: { type: SUBCONTRACT_VARIATION_RECORD_TYPE, id: row.id },
        templateKey: SUBCONTRACT_VARIATION_TEMPLATE_KEY,
        instanceId: row.workflowInstanceId,
        ensureChain: () => ensureSubcontractVariationChain(tx, row.tenantId),
      },
      {
        actor: actorOf(caller),
        factsPublic: { subcontractVariationId: row.id },
        makerIds: [row.createdBy, ...row.editedBy],
      },
    );
    const stored = await repository.updateSubcontractVariation(tx, row, {
      workflowInstanceId: instanceId,
    });
    if (stored === undefined) throw variationForbidden();
    return stored;
  }

  async recall(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredSubcontractVariation,
  ): Promise<void> {
    if (row.workflowInstanceId === null) throw new Error('A record in review has an instance.');
    await this.engine.recall(tx, { actor: actorOf(caller), instanceId: row.workflowInstanceId });
  }

  end(tx: TenantTransaction, row: StoredSubcontractVariation): Promise<void> {
    return endRound(this.engine, tx, row.workflowInstanceId);
  }

  /**
   * The step the caller may decide, and whether the record waits with nobody who may: everyone
   * entitled wrote or sent it.
   */
  async assessment(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredSubcontractVariation,
  ): Promise<Pick<SubcontractVariationDetail, 'openStep' | 'assessorMissing'>> {
    const openStep = await openStepOf(this.engine, tx, caller, row.workflowInstanceId, {
      barsMakers: true,
    });
    if (row.status !== 'under_assessment' || row.workflowInstanceId === null) {
      return { openStep, assessorMissing: false };
    }
    const { state } = await this.engine.get(tx, row.workflowInstanceId);
    return { openStep, assessorMissing: state.steps.some((one) => one.status === 'unassignable') };
  }
}
