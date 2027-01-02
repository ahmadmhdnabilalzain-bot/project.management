import type { SubmittalResponse, SubmittalReviewStep } from '@pm/contracts';
import type { ReviewStep, StepState } from './step-strip';

/** A cancelled or skipped step was never part of what the person follows, so it is not shown. */
const STEP_STATES: Record<SubmittalReviewStep['status'], StepState | undefined> = {
  pending: 'waiting',
  unassignable: 'waiting',
  open: 'current',
  decided: 'done',
  skipped: undefined,
  cancelled: undefined,
};

const APPROVED_STATES: ReadonlySet<SubmittalResponse['state']> = new Set([
  'approved',
  'approved_with_comments',
]);

export interface StripWords {
  readonly draft: string;
  readonly closed: string;
  readonly unassigned: string;
  readonly date: (iso: string) => string;
}

/** Draft, the steps of the current round in order, and Closed. A step names a company, never a person. */
export function reviewStrip(
  submittal: Pick<SubmittalResponse, 'state' | 'reviewSteps'>,
  words: StripWords,
  now: Date,
): readonly ReviewStep[] {
  const reviews = [...submittal.reviewSteps]
    .sort((a, b) => a.stageIndex - b.stageIndex)
    .flatMap((step): ReviewStep[] => {
      const state = STEP_STATES[step.status];
      if (!state) return [];
      return [
        {
          id: step.stepId,
          name: step.organisationName ?? words.unassigned,
          state,
          ...(step.outcomeCode === null ? {} : { code: step.outcomeCode }),
          ...(step.decidedAt === null ? {} : { date: words.date(step.decidedAt) }),
          ...(state === 'done' || step.dueAt === null
            ? {}
            : {
                due: words.date(step.dueAt),
                isOverdue: state === 'current' && new Date(step.dueAt) < now,
              }),
        },
      ];
    });
  return [
    { id: 'draft', name: words.draft, state: submittal.state === 'draft' ? 'current' : 'done' },
    ...reviews,
    // Not "work may proceed": that stays true while an approved sample is under revision.
    {
      id: 'closed',
      name: words.closed,
      state: APPROVED_STATES.has(submittal.state) ? 'current' : 'waiting',
    },
  ];
}
