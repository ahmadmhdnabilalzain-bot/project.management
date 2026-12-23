/** Where a point stands, as of one revision (docs/design/comment-closeout.md §1). */
import type { PointState, PointVerdict } from '@pm/contracts';

export interface VerdictAt {
  readonly revisionNo: number;
  /** A later step of one round has the last word. */
  readonly stageIndex: number;
  readonly verdict: PointVerdict;
}

export interface PointHistory {
  /** The revision the comment or mark was made on. */
  readonly madeOn: number;
  /** The revisions that hold an answer to it. */
  readonly answeredOn: readonly number[];
  readonly verdicts: readonly VerdictAt[];
  /** The revisions of the submittal that were approved. */
  readonly approvedOn: readonly number[];
}

export function pointState(history: PointHistory, asOf: number): PointState {
  const answered = Math.max(0, ...history.answeredOn.filter((no) => no <= asOf));
  const [last] = history.verdicts
    .filter((verdict) => verdict.revisionNo <= asOf)
    .toSorted((a, b) => b.revisionNo - a.revisionNo || b.stageIndex - a.stageIndex);
  // A verdict speaks of the answers up to its revision; a later answer is not judged by it.
  if (last !== undefined && last.revisionNo >= answered) {
    return last.verdict === 'close' ? 'closed' : 'open';
  }
  if (answered === 0) return 'open';
  return history.approvedOn.some((no) => no >= answered && no <= asOf) ? 'closed' : 'answered';
}

/** Whether revision `revisionNo` cannot be sent before it answers this point. */
export const needsAnswer = (history: PointHistory, revisionNo: number): boolean =>
  history.madeOn < revisionNo &&
  !history.answeredOn.includes(revisionNo) &&
  pointState(history, revisionNo - 1) === 'open';
