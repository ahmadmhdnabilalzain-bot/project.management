/** The rounds of a variation through the engine: submit, send again, recall, withdraw. */
import type { VariationDetail } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import * as repository from '../variation.repository.js';
import type { StoredVariation } from '../variation.repository.js';
import { actorOf, endRound, openRound, openStepOf, type RoundEngine } from './engine-rounds.js';
import { ensureVariationChain, VARIATION_TEMPLATE_KEY } from './variation.chain.js';
import { ASSESSOR_ROLES, type VariationReviewers } from './variation.reviewers.js';

export { openStepOf, type RoundEngine };

export const VARIATION_RECORD_TYPE = 'variation';

export class VariationRounds {
  constructor(
    private readonly engine: RoundEngine,
    private readonly reviewers: Pick<VariationReviewers, 'companies'>,
  ) {}

  /** Whether a consultant on the contract can sign in to assess (R-VAR-4). */
  async engineerPresent(tx: TenantTransaction, contractId: string): Promise<boolean> {
    const companies = await this.reviewers.companies(tx, { contractId, roles: ASSESSOR_ROLES });
    return companies.length > 0;
  }

  /**
   * The first submission starts an instance; after a return the same one opens its next cycle, and
   * after a recall a new one follows it. Answers the row as the opened step left it.
   */
  async start(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
    { engineerPresent }: { readonly engineerPresent: boolean },
  ): Promise<StoredVariation> {
    const round = {
      actor: actorOf(caller),
      // Identifiers and yes-or-no facts only: the instance is read by people who see no amount.
      factsPublic: {
        variationId: row.id,
        engineerPresent,
        ownerRequired: row.ownerApprovalRequired === true,
      },
    };
    const instanceId = await openRound(
      this.engine,
      tx,
      {
        record: { type: VARIATION_RECORD_TYPE, id: row.id },
        templateKey: VARIATION_TEMPLATE_KEY,
        instanceId: row.workflowInstanceId,
        ensureChain: () => ensureVariationChain(tx, row.tenantId),
      },
      round,
    );
    return repository.updateVariation(tx, row.id, { workflowInstanceId: instanceId });
  }

  async recall(tx: TenantTransaction, caller: ContractCaller, row: StoredVariation): Promise<void> {
    await this.engine.recall(tx, { actor: actorOf(caller), instanceId: instanceOf(row) });
  }

  /** The record is given up, so its chain ends with it. */
  end(tx: TenantTransaction, row: StoredVariation): Promise<void> {
    return endRound(this.engine, tx, row.workflowInstanceId);
  }

  openStep(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
  ): Promise<VariationDetail['openStep']> {
    return openStepOf(this.engine, tx, caller, row.workflowInstanceId);
  }
}

function instanceOf(row: StoredVariation): string {
  if (row.workflowInstanceId === null) throw new Error('A variation in review has an instance.');
  return row.workflowInstanceId;
}
