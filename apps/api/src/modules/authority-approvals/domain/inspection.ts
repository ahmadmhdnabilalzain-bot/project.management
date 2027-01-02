/**
 * The rules of an authority visit (authority design §2.6 and §3.2). Pure: the commands and the
 * register ask here and never decide these themselves.
 */

export const VISIT_STATUSES = [
  'requested',
  'scheduled',
  'held',
  'result_recorded',
  'cancelled',
] as const;
/** Who takes part in a chain of visits today. */
export interface ChainSituation {
  readonly hostTakesPart: boolean;
  /** The active main contractors of the project. */
  readonly mainContractors: readonly string[];
}

export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_RESULTS = [
  'passed',
  'passed_with_comments',
  'failed',
  'violation_recorded',
  'not_held',
] as const;
export type VisitResult = (typeof VISIT_RESULTS)[number];

export type VisitCommand = 'schedule' | 'mark_held' | 'record_result' | 'cancel';

const TRANSITIONS: Readonly<Record<VisitStatus, Partial<Record<VisitCommand, VisitStatus>>>> = {
  requested: { schedule: 'scheduled', cancel: 'cancelled' },
  scheduled: {
    schedule: 'scheduled',
    mark_held: 'held',
    // Only "not held": `resultGaps` refuses every other result here.
    record_result: 'result_recorded',
    cancel: 'cancelled',
  },
  held: { record_result: 'result_recorded' },
  result_recorded: {},
  cancelled: {},
};

/** The status a command leads to, or `null` when the visit takes no such command now. */
export const nextStatus = (status: VisitStatus, command: VisitCommand): VisitStatus | null =>
  TRANSITIONS[status][command] ?? null;

export interface ResultInput {
  readonly hasReport: boolean;
  readonly reason: string | null;
  readonly actionCount: number;
}

export type ResultGap = 'held' | 'report' | 'reason' | 'actions' | 'no_actions';

/** What stops this result from being recorded; empty when nothing does. */
export function resultGaps(status: VisitStatus, result: VisitResult, input: ResultInput) {
  const notHeld = result === 'not_held';
  const gaps: ResultGap[] = [];
  if ((status === 'held') === notHeld) gaps.push('held');
  if (notHeld && input.reason === null) gaps.push('reason');
  if (!notHeld && !input.hasReport) gaps.push('report');
  if (result === 'passed_with_comments' && input.actionCount === 0) gaps.push('actions');
  if ((result === 'passed' || notHeld) && input.actionCount > 0) gaps.push('no_actions');
  return gaps;
}

const REINSPECTABLE: ReadonlySet<VisitResult> = new Set([
  'failed',
  'passed_with_comments',
  'violation_recorded',
]);

export const allowsReinspection = (result: VisitResult | null): boolean =>
  result !== null && REINSPECTABLE.has(result);

/** The scan of a result's report: still `checking`, `clean`, or `refused` (infected or rejected). */
export type ReportState = 'checking' | 'clean' | 'refused';

export interface VisitFacts {
  readonly attemptNo: number;
  readonly status: VisitStatus;
  readonly result: VisitResult | null;
  /** `null` when the visit holds no report. */
  readonly report: ReportState | null;
  /** A second person of the responsible side accepted the report. */
  readonly accepted: boolean;
}

const isJudged = (visit: VisitFacts): boolean =>
  visit.result !== null && visit.result !== 'not_held';

const latestFirst = <T extends VisitFacts>(visits: readonly T[]): T[] =>
  visits.toSorted((a, b) => b.attemptNo - a.attemptNo);

/**
 * The visit a further attempt follows, or `null`. It is the latest one that was judged, so that an
 * attempt that was cancelled or never held does not end the chain. A pass whose report the scan
 * refused proves nothing and may be visited again too.
 */
export function reinspectionSource<T extends VisitFacts>(chain: readonly T[]): T | null {
  const newest = latestFirst(chain);
  const at = newest.findIndex(isJudged);
  const judged = newest[at];
  if (judged === undefined) return null;
  const stillToCome = newest
    .slice(0, at)
    .some((visit) => visit.status !== 'cancelled' && visit.result !== 'not_held');
  if (stillToCome) return null;
  return allowsReinspection(judged.result) || judged.report === 'refused' ? judged : null;
}

/** `unaccepted`: passed with a clean report that nobody has accepted yet. */
export type ChainOutcome = 'pending' | 'unaccepted' | 'passed' | 'open_actions' | 'failed';

/**
 * What one chain of visits proves. The latest visit that was judged decides; a failure outranks
 * open comments; a pass counts only once its report is clean; a booking alone proves nothing yet.
 */
export function chainOutcome(
  visits: readonly VisitFacts[],
  openActionCount: number,
): ChainOutcome | null {
  const judged = latestFirst(visits).find(isJudged);
  if (judged === undefined) {
    return visits.some((visit) => visit.status !== 'cancelled') ? 'pending' : null;
  }
  if (judged.result === 'failed' || judged.result === 'violation_recorded') return 'failed';
  if (openActionCount > 0) return 'open_actions';
  if (judged.report !== 'clean') return 'pending';
  return judged.accepted ? 'passed' : 'unaccepted';
}

const WORST_FIRST: readonly ChainOutcome[] = [
  'failed',
  'open_actions',
  'pending',
  'unaccepted',
  'passed',
];

/** Several chains may answer one item (one per place): the worst of them is its answer. */
export const worstOutcome = (outcomes: readonly ChainOutcome[]): ChainOutcome | null =>
  WORST_FIRST.find((outcome) => outcomes.includes(outcome)) ?? null;
