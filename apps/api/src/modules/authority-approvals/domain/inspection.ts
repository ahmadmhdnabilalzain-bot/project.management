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

export interface VisitFacts {
  readonly attemptNo: number;
  readonly status: VisitStatus;
  readonly result: VisitResult | null;
}

export type ChainOutcome = 'pending' | 'passed' | 'open_actions' | 'failed';

/**
 * What one chain of visits proves. The latest visit that was judged decides; a failure outranks
 * open comments; a booking alone proves nothing yet.
 */
export function chainOutcome(
  visits: readonly VisitFacts[],
  openActionCount: number,
): ChainOutcome | null {
  const judged = visits
    .filter((visit) => visit.result !== null && visit.result !== 'not_held')
    .sort((a, b) => b.attemptNo - a.attemptNo)[0];
  if (judged === undefined) {
    return visits.some((visit) => visit.status !== 'cancelled') ? 'pending' : null;
  }
  if (judged.result === 'failed' || judged.result === 'violation_recorded') return 'failed';
  return openActionCount > 0 ? 'open_actions' : 'passed';
}

const WORST_FIRST: readonly ChainOutcome[] = ['failed', 'open_actions', 'pending', 'passed'];

/** Several chains may answer one item (one per place): the worst of them is its answer. */
export const worstOutcome = (outcomes: readonly ChainOutcome[]): ChainOutcome | null =>
  WORST_FIRST.find((outcome) => outcomes.includes(outcome)) ?? null;
