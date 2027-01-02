/**
 * The state machine of a submittal (design 02 §3.3), with no database and no framework. The engine
 * (ADR-0014) owns the chain; `stateAfterEngine` is the only place its snapshot becomes a module
 * state, so the stored state cannot drift from the chain.
 */
import {
  COMMENT_REQUIRED_OUTCOMES,
  SUBMITTAL_ACTIONS,
  SUBMITTAL_STATES,
  type SubmittalAction,
  type SubmittalState,
  type WorkflowCloseOutcome,
  type WorkflowDecisionOutcome,
  type WorkflowInstanceStatus,
} from '@pm/contracts';

/** The commands of the state machine are the actions the contract offers a caller. */
export const SUBMITTAL_COMMANDS = SUBMITTAL_ACTIONS;
export type SubmittalCommand = SubmittalAction;
export { SUBMITTAL_STATES, type SubmittalState };

/** How the round before the current revision ended; `none` for the first revision. */
export type PreviousRevision = 'none' | 'returned' | 'rejected' | 'approved';

export interface SubmittalPosition {
  readonly state: SubmittalState;
  readonly previousRevision: PreviousRevision;
  /** Whether any revision was approved: that approval is not to be withdrawn with a later one. */
  readonly wasApproved: boolean;
  /** Whether any step of the current round has a decision. */
  readonly hasDecision: boolean;
}

export type CommandRefusal =
  'wrong_state' | 'revision_in_review' | 'decision_recorded' | 'approval_stands';

export type CommandCheck =
  { readonly ok: true } | { readonly ok: false; readonly refusal: CommandRefusal };

const ALLOWED_STATES: Readonly<Record<SubmittalCommand, readonly SubmittalState[]>> = {
  edit: ['draft'],
  submit: ['draft'],
  recall: ['submitted', 'in_review'],
  withdraw: ['draft', 'submitted', 'in_review', 'returned', 'rejected'],
  // After a withdrawal only for a submittal that was sent, and after an approval only for some
  // kinds; `mayBeRevised` knows which.
  startRevision: ['returned', 'rejected', 'approved', 'approved_with_comments', 'withdrawn'],
  discardRevision: ['draft'],
};

const IN_REVIEW: readonly SubmittalState[] = ['submitted', 'in_review'];

const refused = (refusal: CommandRefusal): CommandCheck => ({ ok: false, refusal });

/** May this command run now? Who may run it is the policy service's question, not this one's. */
export function checkCommand(command: SubmittalCommand, at: SubmittalPosition): CommandCheck {
  if (!ALLOWED_STATES[command].includes(at.state)) {
    return refused(
      command === 'submit' && IN_REVIEW.includes(at.state) ? 'revision_in_review' : 'wrong_state',
    );
  }
  if (command === 'recall' && at.hasDecision) return refused('decision_recorded');
  // Withdrawal marks the whole submittal, an earlier approval included. A draft that follows one
  // is thrown away on its own instead.
  if (command === 'withdraw' && at.wasApproved) return refused('approval_stands');
  if (command === 'discardRevision' && !at.wasApproved) return refused('wrong_state');
  return { ok: true };
}

export interface EngineSnapshot {
  readonly status: WorkflowInstanceStatus;
  readonly closeOutcome: WorkflowCloseOutcome | null;
  readonly decisiveOutcome: WorkflowDecisionOutcome | 'deemed_accepted' | null;
}

export function stateAfterEngine(snapshot: EngineSnapshot): SubmittalState {
  const { status, closeOutcome, decisiveOutcome } = snapshot;
  if (status === 'open') return 'in_review';
  if (status === 'awaiting_resubmission') {
    if (decisiveOutcome === 'revise_and_resubmit') return 'returned';
    if (decisiveOutcome === 'rejected') return 'rejected';
    throw unreadable(snapshot);
  }
  if (closeOutcome === 'withdrawn') return 'withdrawn';
  // Two reviews side by side close with the worse code, whichever of them answered last.
  if (closeOutcome === 'approved_with_comments' || decisiveOutcome === 'approved_with_comments') {
    return 'approved_with_comments';
  }
  if (decisiveOutcome === 'approved') return 'approved';
  if (closeOutcome === 'approved') return closeOutcome;
  if (closeOutcome === 'deemed_accepted') return 'approved';
  throw unreadable(snapshot);
}

function unreadable({ status, closeOutcome, decisiveOutcome }: EngineSnapshot): Error {
  return new Error(
    `No submittal state for engine status ${status}, close ${String(closeOutcome)}, ` +
      `decisive ${String(decisiveOutcome)}. The chain template allows an outcome this module does not handle.`,
  );
}

/** While any approval of the chain is open, nothing says that work may proceed. */
export function workMayProceed(state: SubmittalState): boolean {
  return state === 'approved' || state === 'approved_with_comments';
}

/**
 * For a submittal that is revised after approval: the last answer that decides still approves.
 * A revision in draft, in review or sent back leaves the earlier approval standing; a rejection
 * ends it. States are newest first.
 */
export function approvalStands(states: readonly SubmittalState[]): boolean {
  const decisive = states.find((state) => state === 'rejected' || workMayProceed(state));
  return decisive !== undefined && workMayProceed(decisive);
}

/** Codes B, C and D need a comment: the engine's own list, so that no screen promises otherwise. */
export function commentRequired(outcome: WorkflowDecisionOutcome): boolean {
  return COMMENT_REQUIRED_OUTCOMES.includes(outcome);
}
