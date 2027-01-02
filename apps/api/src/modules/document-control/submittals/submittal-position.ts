import { type PreviousRevision, workMayProceed } from './domain/submittal-state.js';
import { SAMPLE_KIND } from './material-samples.port.js';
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
    wasApproved: submittal.revisions.some((revision) => workMayProceed(revision.state)),
    revisableWhenApproved: submittal.kind === SAMPLE_KIND,
    hasDecision: steps.some((step) => step.decidedAt !== null),
    submitterId: steps[0]?.submitterId ?? null,
    sharedOutside: submittal.sharedOutside,
    wasSent: submittal.ref !== null,
  };
}
