import type { ClauseReason } from '@pm/contracts';
import type { DecisionAnswers } from './ports.js';

/**
 * The answers of a decision in one form, whatever order they were sent in, so that the challenge
 * and the decision sign the same bytes. Undefined when nothing was answered.
 */
export function decisionAnswers({
  clauseReasons = [],
  acceptEqual = false,
}: {
  readonly clauseReasons?: readonly ClauseReason[] | undefined;
  readonly acceptEqual?: boolean | undefined;
}): DecisionAnswers | undefined {
  if (clauseReasons.length === 0 && !acceptEqual) return undefined;
  return {
    // By code point: the order must not depend on the locale of the server.
    clauseReasons: [...clauseReasons].sort((a, b) =>
      a.clause < b.clause ? -1 : Number(a.clause > b.clause),
    ),
    acceptEqual,
  };
}
