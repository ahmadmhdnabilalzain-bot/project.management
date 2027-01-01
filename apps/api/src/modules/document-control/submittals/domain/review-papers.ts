import { DEFAULT_SUBMITTAL_OUTCOME_CODES, type SubmittalOutcome } from '@pm/contracts';
import { sendsBack } from './resubmission-due.js';

/** One answer that goes on paper: the sheet, and for the consultant's answer the stamp. */
export interface Paper<T> {
  readonly decision: T;
  /** The code the paper prints: of two approvals side by side, the worse. */
  readonly prints: SubmittalOutcome;
  readonly stamped: boolean;
}

interface Answer {
  readonly stepId: string;
  readonly stepKey: string;
  readonly outcome: SubmittalOutcome;
}

const PAIR: ReadonlySet<string> = new Set(['consultantReview', 'hseReview']);

const worseOf = (one: SubmittalOutcome, two: SubmittalOutcome): SubmittalOutcome =>
  one === 'approved_with_comments' ? one : two;

/** The HSE review stamps nothing: the consultant's stamp is the one on the file (design §2.4.4a). */
const paperOf = <T extends Answer>(decision: T, prints: SubmittalOutcome): Paper<T> => ({
  decision,
  prints,
  stamped: decision.stepKey !== 'hseReview',
});

/** As the sheet names the codes; in English, the language of every document until projects hold one. */
const CODE_WORDS: Readonly<Record<SubmittalOutcome, string>> = {
  approved: 'Approved',
  approved_with_comments: 'Approved with comments',
  revise_and_resubmit: 'Revise and resubmit',
  rejected: 'Rejected',
};

/** A code the reviewer did not give themselves is never put over their signature. */
export function asSigned<S>(
  paper: Paper<Answer>,
  reviewer: string,
  signature: S | undefined,
): { readonly note: string | undefined; readonly stampSignature: S | undefined } {
  const own = paper.decision.outcome;
  if (own === paper.prints) return { note: undefined, stampSignature: signature };
  const code = `${DEFAULT_SUBMITTAL_OUTCOME_CODES[own]}, ${CODE_WORDS[own]}`;
  return {
    note:
      `${reviewer} answered ${code}. The code on this sheet is that of the review as a whole, ` +
      'the worse of its two answers.',
    stampSignature: undefined,
  };
}

/**
 * What is printed now that `current` is decided. A paper never changes and an ended round releases
 * every one of them, so no approval is printed while it can still be overturned: not beside an
 * answer that sends the submittal back, and, where two reviews run side by side, not until both
 * are in. Then both are printed together.
 */
export function papersOf<T extends Answer>(
  sideBySide: boolean,
  current: T,
  decided: readonly T[],
): readonly Paper<T>[] {
  const others = decided.filter((each) => each.stepId !== current.stepId);
  if (sendsBack(current.outcome)) return [paperOf(current, current.outcome)];
  if (others.some((each) => sendsBack(each.outcome))) return [];
  if (!sideBySide || !PAIR.has(current.stepKey)) return [paperOf(current, current.outcome)];
  const beside = others.find((each) => PAIR.has(each.stepKey));
  if (beside === undefined) return [];
  const prints = worseOf(current.outcome, beside.outcome);
  return [paperOf(beside, prints), paperOf(current, prints)];
}
