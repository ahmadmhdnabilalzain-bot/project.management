import { INTERNAL_STEP_KEYS } from './domain/review-chain.js';
import type { PreviousRevision } from './domain/submittal-state.js';
import type { Submittal } from './submittal.model.js';

/** How the round before the revision shown ended. */
export function previousRevisionOf({ revisions }: Pick<Submittal, 'revisions'>): PreviousRevision {
  switch (revisions[1]?.state) {
    case 'returned':
      return 'returned';
    case 'rejected':
      return 'rejected';
    case 'approved':
    case 'approved_with_comments':
      return 'approved';
    default:
      return 'none';
  }
}

/** Where the revision shown stands, as the state machine and the offered actions read it. */
export function positionOf(submittal: Submittal) {
  const steps = submittal.reviewSteps;
  return {
    state: submittal.state,
    previousRevision: previousRevisionOf(submittal),
    hasDecision: steps.some((step) => step.decidedAt !== null),
    // The contractor's own check names who sent it; only a hand-over makes the owner another.
    senderLeft: steps.some(
      (step) =>
        INTERNAL_STEP_KEYS.has(step.stepKey) && step.organisationId !== submittal.ownerOrgId,
    ),
    submitterId: steps[0]?.submitterId ?? null,
    sharedOutside: submittal.sharedOutside,
    wasSent: submittal.ref !== null,
  };
}
