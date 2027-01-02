import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { InstanceRepository } from '../../../platform/workflow/index.js';
import type { SentRevision } from './date.repository.js';

/** The consultant's step: its company answers for the dates of what it sends back. */
export const REVIEWER_STEP_KEY = 'consultantReview';

export type ReviewerInstances = Pick<InstanceRepository, 'findById' | 'load'>;

export async function reviewerCompany(
  tx: TenantTransaction,
  instances: ReviewerInstances,
  sent: Pick<SentRevision, 'workflowInstanceId' | 'workflowCycle'>,
): Promise<string | null> {
  if (sent.workflowInstanceId === null) return null;
  const ref = await instances.findById(tx, sent.workflowInstanceId);
  if (ref === null) return null;
  const { state } = await instances.load(tx, ref);
  const step = state.steps.find(
    (candidate) => candidate.key === REVIEWER_STEP_KEY && candidate.cycle === sent.workflowCycle,
  );
  return step?.candidates[0]?.organisationId ?? null;
}
