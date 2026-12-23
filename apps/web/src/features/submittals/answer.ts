/**
 * The answer of a submittal and the documents made of it, read from what the server told this
 * company. Nothing is guessed: a document or a result that is not listed does not exist here.
 */
import type {
  SubmittalDetail,
  SubmittalReviewSheet,
  SubmittalStampedFile,
  SubmittalState,
} from '@pm/contracts';

/** The states a finished round leaves. */
const ENDED: ReadonlySet<SubmittalState> = new Set([
  'approved',
  'approved_with_comments',
  'returned',
  'rejected',
]);

/** As the server's `hasEnded`: a withdrawn round had ended only if a step had sent it back. */
function hasEnded({ state, reviewSteps }: SubmittalDetail): boolean {
  if (state !== 'withdrawn') return ENDED.has(state);
  return reviewSteps.some(
    ({ outcome }) => outcome === 'revise_and_resubmit' || outcome === 'rejected',
  );
}

export type Answer = SubmittalDetail['reviewSteps'][number] & {
  readonly outcome: NonNullable<SubmittalDetail['outcome']>;
};

export interface DecisionDocuments {
  readonly sheets: readonly SubmittalReviewSheet[];
  readonly stamped: readonly SubmittalStampedFile[];
}

export function documentsOf(submittal: SubmittalDetail, revisionId: string): DecisionDocuments {
  const of = <T extends SubmittalReviewSheet>(list: readonly T[]) =>
    list.filter((entry) => entry.revisionId === revisionId);
  return { sheets: of(submittal.reviewSheets), stamped: of(submittal.stampedFiles) };
}

/**
 * The decision that answers the revision shown: the last one of an ended round. While a further
 * approval is open, only a decision that has documents is one that leaves the deciding company,
 * so a company's own check is not shown as an answer.
 */
export function answerOf(submittal: SubmittalDetail): Answer | undefined {
  const { sheets, stamped } = documentsOf(submittal, submittal.revisionId);
  const reported = new Set([...sheets, ...stamped].map((entry) => entry.stepId));
  return submittal.reviewSteps
    .filter((step): step is Answer => step.status === 'decided' && step.outcome !== null)
    .filter((step) => hasEnded(submittal) || reported.has(step.stepId))
    .sort((a, b) => b.stageIndex - a.stageIndex)[0];
}

/** Attachments the system made. They are files of the record, but nobody uploaded them. */
export function generatedIds(submittal: SubmittalDetail): ReadonlySet<string> {
  return new Set(
    [...submittal.reviewSheets, ...submittal.stampedFiles].flatMap(
      (entry) => entry.file?.attachmentId ?? [],
    ),
  );
}

/** The steps with a document that failed or that the server calls late: what may be asked again. */
export function stepsToAsk({ sheets, stamped }: DecisionDocuments): readonly string[] {
  return [
    ...new Set(
      [...sheets, ...stamped]
        .filter((entry) => entry.state === 'failed' || entry.isLate === true)
        .map((entry) => entry.stepId),
    ),
  ];
}
