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
  type SubmittalStampedFile,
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
]);

export const isSubmittalOutcome = (value: string | null): value is SubmittalOutcome =>
  SUBMITTAL_OUTCOMES.some((outcome) => outcome === value);

export function mayReadResult(
  step: Pick<ReviewStepRecord, 'stepKey' | 'organisationId'>,
  orgId: string,
  ended: boolean,
): boolean {
  if (step.organisationId === orgId) return true;
  return ended && !INTERNAL_STEP_KEYS.has(step.stepKey);
}

/** A withdrawn round had ended only if a step had sent it back: it may be withdrawn mid-review. */
export function hasEnded(
  state: SubmittalState,
  steps: readonly Pick<ReviewStepRecord, 'outcome'>[],
): boolean {
  if (state !== 'withdrawn') return ENDED.has(state);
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
    const readable = mayReadResult(step, viewer.orgId, ended);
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

/** A document of a decision as stored (a sheet or a stamped file), with the step it reports. */
export interface ReviewSheetRecord {
  readonly template: string;
  /** For a stamped file, the upload whose canonical copy it is drawn on. */
  readonly sourceAttachmentId: string | null;
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly revisionState: SubmittalState;
  readonly stepId: string;
  readonly stepKey: string;
  /** What the step decided, which says whether a withdrawn round had ended. */
  readonly outcome: string | null;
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

/** A document of a decision says what its result says, so the same companies are told of it. */
function told(records: readonly ReviewSheetRecord[], orgId: string, template: string) {
  const ended = (of: ReviewSheetRecord) =>
    hasEnded(
      of.revisionState,
      records.filter((record) => record.revisionId === of.revisionId),
    );
  return records
    .filter((record) => record.template === template && mayReadResult(record, orgId, ended(record)))
    .map((record) => ({
      revisionId: record.revisionId,
      revisionNo: record.revisionNo,
      stepId: record.stepId,
      organisationId: record.organisationId,
      organisationName: record.organisationName,
      state: DOCUMENT_STATE[record.jobStatus],
      file: record.file,
      sourceAttachmentId: record.sourceAttachmentId,
    }));
}

export function reviewSheetsFor(
  records: readonly ReviewSheetRecord[],
  orgId: string,
): SubmittalReviewSheet[] {
  return told(records, orgId, 'review-sheet').map(
    ({ sourceAttachmentId: _none, ...sheet }) => sheet,
  );
}

export function stampedFilesFor(
  records: readonly ReviewSheetRecord[],
  orgId: string,
): SubmittalStampedFile[] {
  return told(records, orgId, 'review-stamp').flatMap(({ sourceAttachmentId, ...file }) =>
    sourceAttachmentId === null ? [] : [{ ...file, sourceAttachmentId }],
  );
}
