/**
 * What a consultant must and may say when deciding on an offer
 * (docs/design/specified-against-submitted.md section 2.4, steps 4 and 5).
 */
import type { ClauseReason, ComparisonResult, RequirementClause } from '@pm/contracts';

export interface Answers {
  readonly reasons: readonly ClauseReason[];
  readonly acceptEqual: boolean;
}

export interface DecidedOffer {
  readonly approves: boolean;
  readonly clauses: readonly Pick<RequirementClause, 'clause' | 'mandatory'>[];
  readonly result: ComparisonResult;
}

export type AnswerProblem =
  | { readonly kind: 'reasons_missing'; readonly clauses: readonly string[] }
  | { readonly kind: 'not_asked'; readonly path: 'clauseReasons' | 'acceptEqual' };

/** What an approval cannot pass over in silence. */
const NOT_PLAINLY_MET: ReadonlySet<string> = new Set(['deviates', 'missing', 'judge']);

/** The mandatory clauses that deviate, are missing or were left to a person. */
function unmet({ clauses, result }: DecidedOffer): string[] {
  const mandatory = new Set(clauses.filter((row) => row.mandatory).map((row) => row.clause));
  return result.clauses
    .filter((row) => mandatory.has(row.clause) && NOT_PLAINLY_MET.has(row.verdict))
    .map((row) => row.clause);
}

/** What is wrong with the answers, or null. Nothing sent is ever silently dropped. */
export function answerProblem(offer: DecidedOffer, answers: Answers): AnswerProblem | null {
  const open = offer.approves ? unmet(offer) : [];
  if (answers.reasons.some((row) => !open.includes(row.clause))) {
    return { kind: 'not_asked', path: 'clauseReasons' };
  }
  if (answers.acceptEqual && !(offer.approves && offer.result.maker === 'equal_proposed')) {
    return { kind: 'not_asked', path: 'acceptEqual' };
  }
  const explained = new Set(answers.reasons.map((row) => row.clause));
  const missing = open.filter((clause) => !explained.has(clause));
  return missing.length === 0 ? null : { kind: 'reasons_missing', clauses: missing };
}
