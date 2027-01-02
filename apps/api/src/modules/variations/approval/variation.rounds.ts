/** The rounds of a variation through the engine: submit, send again, recall, withdraw. */
import type { VariationDetail } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import * as repository from '../variation.repository.js';
import type { StoredVariation } from '../variation.repository.js';
import { ensureVariationChain, VARIATION_TEMPLATE_KEY } from './variation.chain.js';
import { ASSESSOR_ROLES, type VariationReviewers } from './variation.reviewers.js';

export const VARIATION_RECORD_TYPE = 'variation';

export type RoundEngine = Pick<
  WorkflowEngineService,
  'get' | 'submit' | 'resubmit' | 'recall' | 'systemWithdraw'
>;

const actorOf = ({ principal, participantId }: ContractCaller) => ({
  userId: principal.userId,
  organisationId: principal.orgId,
  participantId,
});

/** The open step the caller may decide, by the people it opened for. */
export async function openStepOf(
  engine: Pick<RoundEngine, 'get'>,
  tx: TenantTransaction,
  { principal }: ContractCaller,
  instanceId: string | null,
): Promise<VariationDetail['openStep']> {
  if (instanceId === null) return null;
  const { state } = await engine.get(tx, instanceId);
  const step = state.steps.find(
    (one) =>
      one.status === 'open' &&
      one.candidates.some(
        (candidate) =>
          candidate.userId === principal.userId && candidate.organisationId === principal.orgId,
      ),
  );
  return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
}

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
    const instanceId = await this.open(tx, row, round);
    return repository.updateVariation(tx, row.id, { workflowInstanceId: instanceId });
  }

  async recall(tx: TenantTransaction, caller: ContractCaller, row: StoredVariation): Promise<void> {
    await this.engine.recall(tx, { actor: actorOf(caller), instanceId: instanceOf(row) });
  }

  /** The record is given up, so its chain ends with it. */
  async end(tx: TenantTransaction, row: StoredVariation): Promise<void> {
    if (row.workflowInstanceId === null) return;
    const { state } = await this.engine.get(tx, row.workflowInstanceId);
    if (state.status === 'closed') return;
    await this.engine.systemWithdraw(tx, { instanceId: state.id, reasonCode: 'cancelled' });
  }

  openStep(
    tx: TenantTransaction,
    caller: ContractCaller,
    row: StoredVariation,
  ): Promise<VariationDetail['openStep']> {
    return openStepOf(this.engine, tx, caller, row.workflowInstanceId);
  }

  private async open(
    tx: TenantTransaction,
    row: StoredVariation,
    round: Pick<Parameters<RoundEngine['submit']>[1], 'actor' | 'factsPublic'>,
  ): Promise<string> {
    // Before either way in: a resubmission too runs on the latest published chain.
    await ensureVariationChain(tx, row.tenantId);
    if (row.workflowInstanceId !== null) {
      const { state } = await this.engine.get(tx, row.workflowInstanceId);
      if (state.status === 'awaiting_resubmission') {
        await this.engine.resubmit(tx, { ...round, instanceId: state.id });
        return state.id;
      }
    }
    const snapshot = await this.engine.submit(tx, {
      ...round,
      record: { type: VARIATION_RECORD_TYPE, id: row.id },
      templateKey: VARIATION_TEMPLATE_KEY,
      ...(row.workflowInstanceId === null ? {} : { previousInstanceId: row.workflowInstanceId }),
    });
    return snapshot.state.id;
  }
}

function instanceOf(row: StoredVariation): string {
  if (row.workflowInstanceId === null) throw new Error('A variation in review has an instance.');
  return row.workflowInstanceId;
}
