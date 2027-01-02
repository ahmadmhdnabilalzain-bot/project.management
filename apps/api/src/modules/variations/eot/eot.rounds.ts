/** The rounds of a claim through the engine: submit, send again, and the caller's open step. */
import type { EotClaimDetail } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { ensureEotChain, EOT_RECORD_TYPE, EOT_TEMPLATE_KEY } from './approval-chain.js';
import * as repository from './eot.repository.js';
import type { StoredClaim } from './eot.repository.js';

export type ClaimEngine = Pick<WorkflowEngineService, 'get' | 'submit' | 'resubmit'>;

export class EotRounds {
  constructor(private readonly engine: ClaimEngine) {}

  /**
   * The first submission starts an instance; after a return or a refusal the same one opens its
   * next cycle. Answers the row as the opened step left it.
   */
  async start(
    tx: TenantTransaction,
    { principal, participantId }: ContractCaller,
    row: StoredClaim,
  ): Promise<StoredClaim> {
    const round = {
      actor: { userId: principal.userId, organisationId: principal.orgId, participantId },
      // An identifier only: the instance is read by people who see no amount.
      factsPublic: { eotClaimId: row.id },
    };
    // Before either way in: a resubmission too runs on the latest published chain.
    await ensureEotChain(tx, row.tenantId);
    if (row.workflowInstanceId !== null) {
      await this.engine.resubmit(tx, { ...round, instanceId: row.workflowInstanceId });
      return reread(tx, row.id);
    }
    const snapshot = await this.engine.submit(tx, {
      ...round,
      record: { type: EOT_RECORD_TYPE, id: row.id },
      templateKey: EOT_TEMPLATE_KEY,
    });
    return repository.updateClaim(tx, row.id, { workflowInstanceId: snapshot.state.id });
  }

  /** The open step the caller may decide, by the people it opened for. */
  async openStep(
    tx: TenantTransaction,
    { principal }: ContractCaller,
    row: StoredClaim,
  ): Promise<EotClaimDetail['openStep']> {
    if (row.workflowInstanceId === null) return null;
    const { state } = await this.engine.get(tx, row.workflowInstanceId);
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
}

async function reread(tx: TenantTransaction, id: string): Promise<StoredClaim> {
  const row = await repository.findClaim(tx, id);
  if (row === undefined) throw new Error('A submitted claim is read by its raiser.');
  return row;
}
