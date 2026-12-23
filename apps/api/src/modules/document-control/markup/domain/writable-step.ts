import { isReviewStepKey, REVIEW_STEPS } from '../../submittals/domain/review-chain.js';
import type { ReviewStepRecord } from '../../submittals/domain/review-view.js';

export interface Writer {
  readonly userId: string;
  readonly orgId: string;
  may(permission: string): boolean;
}

/**
 * The step this person may draw and comment in: open, of their company, offered to them, and not on
 * work they prepared or sent, so whoever could not decide it cannot mark it up either.
 */
export function writableStep(
  steps: readonly ReviewStepRecord[],
  contributorIds: readonly string[],
  writer: Writer,
): ReviewStepRecord | undefined {
  return steps.find(
    (step) =>
      step.status === 'open' &&
      step.organisationId === writer.orgId &&
      step.candidateUserIds.includes(writer.userId) &&
      !step.submitterIds.includes(writer.userId) &&
      !contributorIds.includes(writer.userId) &&
      isReviewStepKey(step.stepKey) &&
      writer.may(REVIEW_STEPS[step.stepKey].permission),
  );
}
