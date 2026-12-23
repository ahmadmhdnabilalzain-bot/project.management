import type { ClauseResult, Comparison, OfferedValue, Verdict } from './types.js';

export type RevisionChange =
  'resolved' | 'answered' | 'new_problem' | 'still_open' | 'changed' | 'unchanged';

export interface ClauseChange {
  readonly clause: string;
  readonly before: ClauseResult | undefined;
  readonly after: ClauseResult;
  readonly change: RevisionChange;
}

const isProblem = (verdict: Verdict): boolean => verdict === 'deviates' || verdict === 'missing';

/** What the data sheet says, without the page it says it on. */
function said(value: OfferedValue | undefined): string {
  if (value === undefined) return '';
  return JSON.stringify([
    value.number,
    value.unit,
    value.text,
    value.yes,
    value.standards,
    value.claimsEquivalence,
  ]);
}

function changeOf(before: ClauseResult | undefined, after: ClauseResult): RevisionChange {
  const was = before !== undefined && isProblem(before.verdict);
  const is = isProblem(after.verdict);
  if (was && is) return 'still_open';
  // Something was sent, and only a person can say whether it closes the point.
  if (was) return after.verdict === 'judge' ? 'answered' : 'resolved';
  if (is) return 'new_problem';
  return said(before?.offered) === said(after.offered) ? 'unchanged' : 'changed';
}

/** How each clause of the present revision stands against the earlier one. */
export function compareRevisions(before: Comparison, after: Comparison): ClauseChange[] {
  const earlier = new Map(before.clauses.map((c) => [c.requirement.clause, c]));
  return after.clauses.map((result) => {
    const clause = result.requirement.clause;
    const previous = earlier.get(clause);
    return { clause, before: previous, after: result, change: changeOf(previous, result) };
  });
}
