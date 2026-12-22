import type { WorkflowDecisionOutcome } from '@pm/contracts';

/**
 * The rules of a review stamp (design 02 §2.4.4a, RULINGS §17), with no database and no framework.
 * The review sheet applies the same comment rules in its own schema.
 */

/** The unbound-signature lifetime of the signatures design: the stamp prints its own date. */
export const STAMP_MAX_AGE_MS = 30 * 60 * 1000;

export type CommentRefusal = 'comment_required' | 'action_comment_with_approval';

export interface ReviewedComment {
  readonly requiresAction: boolean;
}

/** Whether a new comment asks for an action unless the reviewer says otherwise (design 02 §2.4.3). */
export function actionRequiredByDefault(outcome: WorkflowDecisionOutcome): boolean {
  return outcome === 'approved_with_comments' || outcome === 'revise_and_resubmit';
}

/** Why the sealed comments do not fit the code, or null when they do. */
export function commentRefusal(
  outcome: WorkflowDecisionOutcome,
  comments: readonly ReviewedComment[],
): CommentRefusal | null {
  if (outcome === 'approved') {
    return comments.some((comment) => comment.requiresAction)
      ? 'action_comment_with_approval'
      : null;
  }
  return comments.length === 0 ? 'comment_required' : null;
}

export interface StampStanding {
  readonly workMayProceed: boolean;
  /** The organisation whose approval is still pending, if any. */
  readonly awaiting: string | null;
}

/** What a stamp may say: nothing about proceeding while another approval of the chain is open. */
export function stampStanding(
  outcome: WorkflowDecisionOutcome,
  awaiting: string | null,
): StampStanding {
  const approves = outcome === 'approved' || outcome === 'approved_with_comments';
  return { workMayProceed: approves && awaiting === null, awaiting };
}

export interface AppliedStamp {
  readonly stepId: string;
  readonly outcome: WorkflowDecisionOutcome;
  readonly appliedByUserId: string;
  readonly appliedAt: Date;
}

export interface StampedDecision {
  readonly stepId: string;
  readonly outcome: WorkflowDecisionOutcome;
  readonly deciderUserId: string;
  /** The server clock at the decision. */
  readonly at: Date;
}

export type StampRefusal = 'REVIEW_STAMP_REQUIRED' | 'REVIEW_STAMP_CODE_MISMATCH';

/** Whether a decision may use the stamp. A stamp binds the step, the outcome and the decider. */
export function checkStampForDecision(
  stamp: AppliedStamp | undefined,
  decision: StampedDecision,
): StampRefusal | null {
  const age = stamp === undefined ? 0 : decision.at.getTime() - stamp.appliedAt.getTime();
  if (
    stamp?.stepId !== decision.stepId ||
    stamp.appliedByUserId !== decision.deciderUserId ||
    age < 0 ||
    age > STAMP_MAX_AGE_MS
  ) {
    return 'REVIEW_STAMP_REQUIRED';
  }
  return stamp.outcome === decision.outcome ? null : 'REVIEW_STAMP_CODE_MISMATCH';
}
