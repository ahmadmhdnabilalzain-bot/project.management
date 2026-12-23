/**
 * What each company sees of a review round, with no database. Who may read a submittal is row
 * security's question; this one is what that reader is told about each step (design 02 §3.3):
 * that it is open, with whom and since when, always; its outcome and comment only to the company
 * that decides it, until the round has ended. The contractor's internal check stays with the
 * contractor for good.
 */
import {
  DEFAULT_SUBMITTAL_OUTCOME_CODES,
  SUBMITTAL_OUTCOMES,
  type SubmittalOutcome,
  type SubmittalReviewSheet,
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

const ENDED: ReadonlySet<SubmittalState> = new Set([
  'approved',
  'approved_with_comments',
  'returned',
  'rejected',
  // Only a round that had ended can be withdrawn.
  'withdrawn',
]);

export const isSubmittalOutcome = (value: string | null): value is SubmittalOutcome =>
  SUBMITTAL_OUTCOMES.some((outcome) => outcome === value);

export function mayReadResult(
  step: Pick<ReviewStepRecord, 'stepKey' | 'organisationId'>,
  orgId: string,
  state: SubmittalState,
): boolean {
  if (step.organisationId === orgId) return true;
  return ENDED.has(state) && !INTERNAL_STEP_KEYS.has(step.stepKey);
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
  return steps.map((step) => {
    const readable = mayReadResult(step, viewer.orgId, round.state);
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
      rowVersion: step.rowVersion,
      choices: choicesOf(step, viewer, round),
    };
  });
}

/** A sheet as stored, with the step it reports. */
export interface ReviewSheetRecord {
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly revisionState: SubmittalState;
  readonly stepId: string;
  readonly stepKey: string;
  readonly organisationId: string;
  readonly organisationName: string;
  readonly jobStatus: 'queued' | 'running' | 'succeeded' | 'failed';
  readonly file: { readonly attachmentId: string; readonly filename: string } | null;
}

const DOCUMENT_STATE = {
  queued: 'preparing',
  running: 'preparing',
  succeeded: 'ready',
  failed: 'failed',
} as const;

/** A sheet says what the step's result says, so the same companies are told of it. */
export function reviewSheetsFor(
  sheets: readonly ReviewSheetRecord[],
  orgId: string,
): SubmittalReviewSheet[] {
  return sheets
    .filter((sheet) => mayReadResult(sheet, orgId, sheet.revisionState))
    .map(({ revisionState: _state, stepKey: _key, jobStatus, ...sheet }) => ({
      ...sheet,
      state: DOCUMENT_STATE[jobStatus],
    }));
}
