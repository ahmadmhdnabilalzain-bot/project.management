import { mayBeAskedAgain } from '../../../../platform/documents/jobs/render-again.js';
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
  type SubmittalReviewSheet,
  type SubmittalClarification,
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
  /** For who only stands in: the permissions the people they stand in for lend them. */
  readonly standInMay?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Who sent the round: the one person who may recall it. */
  readonly submitterId: string;
  /** Who sent it or prepared it, as the engine knows them. */
  readonly submitterIds: readonly string[];
  /** Each outcome the pinned template allows here, with the permission it needs. */
  readonly outcomePermissions: ReadonlyMap<string, string>;
  /** What the pinned template asks of a decision on this step. */
  readonly signatureRequired: boolean;
  readonly signatureMinAcr: 'pm-password' | 'pm-mfa' | undefined;
  /** The permission of the step itself, which asking a question needs. */
  readonly permission: string;
  /** How many questions the pinned template still allows in this cycle. */
  readonly questionsLeft: number;
  readonly awaitingSince: Date | null;
  /** The company that sent the round, which alone answers. */
  readonly submitterOrganisationId: string;
  readonly clarifications: readonly SubmittalClarification[];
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
type RoundStep = PlacedStep & Pick<ReviewStepRecord, 'status' | 'outcome'>;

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

/** The caller is a person of the open step who has neither sent nor prepared the round. */
const holds = (step: ReviewStepRecord, viewer: ReviewViewer, round: ReviewRound): boolean =>
  step.status === 'open' &&
  step.organisationId === viewer.orgId &&
  step.candidateUserIds.includes(viewer.userId) &&
  !step.submitterIds.includes(viewer.userId) &&
  !round.contributorIds.includes(viewer.userId);

/** The words of a question are for the two companies it passes between. */
const clarificationsFor = (step: ReviewStepRecord, orgId: string) =>
  orgId === step.organisationId || orgId === step.submitterOrganisationId
    ? [...step.clarifications]
    : [];

function choicesOf(
  step: ReviewStepRecord,
  viewer: ReviewViewer,
  round: ReviewRound,
): SubmittalReviewStep['choices'] {
  if (!holds(step, viewer, round)) return [];
  return SUBMITTAL_OUTCOMES.flatMap((outcome) => {
    const permission = step.outcomePermissions.get(outcome);
    if (permission === undefined || !viewer.may(permission)) return [];
    if (step.standInMay?.get(viewer.userId)?.has(permission) === false) return [];
    return [
      {
        outcome,
        outcomeCode: DEFAULT_SUBMITTAL_OUTCOME_CODES[outcome],
        commentRequired: commentRequired(outcome),
      },
    ];
  });
}

type DetailedReviewStep = SubmittalReviewStep & {
  readonly comment: string | null;
  readonly clarifications: SubmittalClarification[];
};

export function reviewStepsFor(
  steps: readonly ReviewStepRecord[],
  viewer: ReviewViewer,
  round: ReviewRound,
): DetailedReviewStep[] {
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
      awaitingSince: step.awaitingSince?.toISOString() ?? null,
      mayAsk:
        holds(step, viewer, round) &&
        step.awaitingSince === null &&
        step.questionsLeft > 0 &&
        viewer.may(step.permission),
      mayAnswer:
        step.status === 'open' &&
        step.awaitingSince !== null &&
        viewer.orgId === step.submitterOrganisationId &&
        viewer.may('submittal:submit'),
      clarifications: clarificationsFor(step, viewer.orgId),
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
  readonly stageIndex: number;
  /** Every opened step of the round, which says who else is told by now. */
  readonly round: readonly RoundStep[];
  readonly organisationId: string;
  readonly organisationName: string;
  readonly jobStatus: 'queued' | 'running' | 'succeeded' | 'failed';
  readonly jobId: string;
  /** The company the job acts as. */
  readonly requestedOrgId: string;
  readonly asksByOrg: Record<string, number>;
  readonly requestedAt: Date;
  readonly file: { readonly attachmentId: string; readonly filename: string } | null;
}

const DOCUMENT_STATE = {
  queued: 'preparing',
  running: 'preparing',
  succeeded: 'ready',
  failed: 'failed',
} as const;

/** A document of a decision says what its result says, so the same companies are told of it. */
export function visibleDocuments(
  records: readonly ReviewSheetRecord[],
  orgId: string,
): readonly ReviewSheetRecord[] {
  return records.filter((record) =>
    mayReadResult(record, orgId, hasEnded(record.revisionState, record.round), record.round),
  );
}

function told(records: readonly ReviewSheetRecord[], orgId: string, template: string, now: Date) {
  return visibleDocuments(records, orgId)
    .filter((record) => record.template === template)
    .map((record) => {
      const state = DOCUMENT_STATE[record.jobStatus];
      const isLate =
        state === 'preparing' &&
        mayBeAskedAgain({ status: record.jobStatus, requestedAt: record.requestedAt }, now);
      return {
        revisionId: record.revisionId,
        revisionNo: record.revisionNo,
        stepId: record.stepId,
        organisationId: record.organisationId,
        organisationName: record.organisationName,
        file: record.file,
        state,
        ...(isLate ? { isLate: true as const } : {}),
        sourceAttachmentId: record.sourceAttachmentId,
      };
    });
}

export function reviewSheetsFor(
  records: readonly ReviewSheetRecord[],
  orgId: string,
  now: Date = new Date(),
): SubmittalReviewSheet[] {
  return told(records, orgId, 'review-sheet', now).map(
    ({ sourceAttachmentId: _none, ...sheet }) => sheet,
  );
}

export function stampedFilesFor(
  records: readonly ReviewSheetRecord[],
  orgId: string,
  now: Date = new Date(),
): SubmittalStampedFile[] {
  return told(records, orgId, 'review-stamp', now).flatMap(({ sourceAttachmentId, ...file }) =>
    sourceAttachmentId === null ? [] : [{ ...file, sourceAttachmentId }],
  );
}
