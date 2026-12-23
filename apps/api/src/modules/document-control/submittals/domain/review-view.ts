/**
 * What each company sees of a review round, with no database. Who may read a submittal is row
 * security's question; this one is what that reader is told about each step (design 02 §3.3):
 * that it is open, with whom and since when, always; its outcome and comment as `mayReadResult`
 * says.
 */
import {
  DEFAULT_SUBMITTAL_OUTCOME_CODES,
  SUBMITTAL_OUTCOMES,
  type SubmittalOutcome,
  type SubmittalReviewStep,
  type SubmittalState,
  type WorkflowStepStatus,
} from '@pm/contracts';
import { INTERNAL_STEP_KEYS } from './review-chain.js';
import { commentRequired } from './submittal-state.js';

/** One opened step of the current round, as stored. */
export interface ReviewStepRecord {
  readonly stepId: string;
  readonly instanceId: string;
  readonly stepKey: string;
  readonly stageIndex: number;
  readonly status: WorkflowStepStatus;
  readonly organisationId: string;
  readonly organisationName: string;
  readonly outcome: string | null;
  readonly codeLetter: string | null;
  readonly openedAt: Date | null;
  readonly dueAt: Date | null;
  readonly decidedAt: Date | null;
  readonly rowVersion: number;
  readonly candidateUserIds: readonly string[];
  /** Who sent the round: the one person who may recall it. */
  readonly submitterId: string;
  /** Who sent it or prepared it, as the engine knows them. */
  readonly submitterIds: readonly string[];
  /** Each outcome the pinned template allows here, with the permission it needs. */
  readonly outcomePermissions: ReadonlyMap<string, string>;
  /** What the pinned template asks of a decision on this step. */
  readonly signatureRequired: boolean;
  readonly signatureMinAcr: 'pm-password' | 'pm-mfa' | undefined;
  /** Loaded for one submittal only; a register page carries none. */
  readonly comment: string | null;
}

export interface ReviewViewer {
  readonly userId: string;
  readonly orgId: string;
  may(permission: string): boolean;
}

export interface ReviewRound {
  readonly state: SubmittalState;
  readonly contributorIds: readonly string[];
}

/** A round in one of these states has ended: its results are told to every holder of the revision. */
export const ENDED_STATES: ReadonlySet<SubmittalState> = new Set([
  'approved',
  'approved_with_comments',
  'returned',
  'rejected',
]);

export const isSubmittalOutcome = (value: string | null): value is SubmittalOutcome =>
  SUBMITTAL_OUTCOMES.some((outcome) => outcome === value);

type PlacedStep = Pick<ReviewStepRecord, 'stepKey' | 'organisationId' | 'stageIndex'>;
type RoundStep = PlacedStep & Pick<ReviewStepRecord, 'status'>;

/**
 * Who is told the outcome, the comment and the sealed markup of a step (RULINGS §26): its company;
 * a later reviewer of the same round once its own step has opened; everybody else when the round
 * has ended. The contractor's internal check is never told to anybody else.
 */
export function mayReadResult(
  step: PlacedStep,
  orgId: string,
  ended: boolean,
  round: readonly RoundStep[],
): boolean {
  if (step.organisationId === orgId) return true;
  if (INTERNAL_STEP_KEYS.has(step.stepKey)) return false;
  return (
    ended ||
    round.some(
      (own) =>
        own.organisationId === orgId &&
        !INTERNAL_STEP_KEYS.has(own.stepKey) &&
        own.stageIndex > step.stageIndex &&
        (own.status === 'open' || own.status === 'decided'),
    )
  );
}

/** A withdrawn round had ended only if a step had sent it back: it may be withdrawn mid-review. */
export function hasEnded(
  state: SubmittalState,
  steps: readonly Pick<ReviewStepRecord, 'outcome'>[],
): boolean {
  if (state !== 'withdrawn') return ENDED_STATES.has(state);
  return steps.some(({ outcome }) => outcome === 'revise_and_resubmit' || outcome === 'rejected');
}

function choicesOf(
  step: ReviewStepRecord,
  viewer: ReviewViewer,
  round: ReviewRound,
): SubmittalReviewStep['choices'] {
  const mayDecide =
    step.status === 'open' &&
    step.organisationId === viewer.orgId &&
    step.candidateUserIds.includes(viewer.userId) &&
    !step.submitterIds.includes(viewer.userId) &&
    !round.contributorIds.includes(viewer.userId);
  if (!mayDecide) return [];
  return SUBMITTAL_OUTCOMES.flatMap((outcome) => {
    const permission = step.outcomePermissions.get(outcome);
    if (permission === undefined || !viewer.may(permission)) return [];
    return [
      {
        outcome,
        outcomeCode: DEFAULT_SUBMITTAL_OUTCOME_CODES[outcome],
        commentRequired: commentRequired(outcome),
      },
    ];
  });
}

export function reviewStepsFor(
  steps: readonly ReviewStepRecord[],
  viewer: ReviewViewer,
  round: ReviewRound,
): (SubmittalReviewStep & { readonly comment: string | null })[] {
  const ended = hasEnded(round.state, steps);
  return steps.map((step) => {
    const readable = mayReadResult(step, viewer.orgId, ended, steps);
    const outcome = readable && isSubmittalOutcome(step.outcome) ? step.outcome : null;
    return {
      stepId: step.stepId,
      stepKey: step.stepKey,
      stageIndex: step.stageIndex,
      status: step.status,
      organisationId: step.organisationId,
      organisationName: step.organisationName,
      outcome,
      outcomeCode: outcome === null ? null : step.codeLetter,
      comment: readable ? step.comment : null,
      openedAt: step.openedAt?.toISOString() ?? null,
      dueAt: step.dueAt?.toISOString() ?? null,
      decidedAt: step.decidedAt?.toISOString() ?? null,
      signatureRequired: step.signatureRequired,
      rowVersion: step.rowVersion,
      choices: choicesOf(step, viewer, round),
    };
  });
}
