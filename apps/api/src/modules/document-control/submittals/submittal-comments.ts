import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import type { Submittal } from './submittal.model.js';

/**
 * The words of each decision of the revision shown. Call it only for a submittal the caller may
 * read; who is told which comment is decided with the rest of the step (`domain/review-view.ts`).
 */
export async function withDecisionComments(
  tx: TenantTransaction,
  engine: Pick<WorkflowEngineService, 'decisionsOf'>,
  submittal: Submittal,
): Promise<Submittal> {
  const [first] = submittal.reviewSteps;
  if (first === undefined) return submittal;
  const decisions = await engine.decisionsOf(tx, first.instanceId);
  const comments = new Map(decisions.map((decision) => [decision.stepId, decision.comment]));
  return {
    ...submittal,
    reviewSteps: submittal.reviewSteps.map((step) => ({
      ...step,
      comment: comments.get(step.stepId) ?? null,
    })),
  };
}
