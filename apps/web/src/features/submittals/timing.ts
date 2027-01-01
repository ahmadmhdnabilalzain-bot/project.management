import type { SubmittalResponse } from '@pm/contracts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long the open review steps have waited, and whether they are late. */
export interface Waiting {
  readonly since: string;
  /** Whole days since then. */
  readonly days: number;
  readonly due: string | null;
  /** Days past the due time, a started day counted as one; zero when not late. */
  readonly lateDays: number;
  /** Days until the due time, a started day counted as one; zero when late or without one. */
  readonly leftDays: number;
}

const earliest = (times: readonly (string | null)[]): string | null =>
  times.filter((time): time is string => time !== null).sort()[0] ?? null;

/**
 * The wait of the open steps of one company, or of any company when none is named. `undefined`
 * when nothing is open there.
 */
export function waitingOf(
  submittal: Pick<SubmittalResponse, 'reviewSteps'>,
  now: Date,
  organisationId?: string | null,
): Waiting | undefined {
  const open = submittal.reviewSteps.filter(
    (step) => step.status === 'open' && (!organisationId || step.organisationId === organisationId),
  );
  const since = earliest(open.map((step) => step.openedAt));
  if (since === null) return undefined;
  const due = earliest(open.map((step) => step.dueAt));
  const past = due === null ? 0 : now.getTime() - new Date(due).getTime();
  return {
    since,
    days: Math.max(0, Math.floor((now.getTime() - new Date(since).getTime()) / DAY_MS)),
    due,
    lateDays: past > 0 ? Math.ceil(past / DAY_MS) : 0,
    leftDays: past < 0 ? Math.ceil(-past / DAY_MS) : 0,
  };
}

/** The date in the UAE, where every review date of the product is counted. */
const uaeDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });

/** Calendar days in the UAE from one instant to another. */
export const daysBetweenInUae = (from: string, to: string): number =>
  Math.round(
    (Date.parse(uaeDate.format(new Date(to))) - Date.parse(uaeDate.format(new Date(from)))) /
      DAY_MS,
  );

/**
 * Whether the contractor is still checking its own submittal. The consultant's days have not begun
 * then: there is no review date to show, and nothing to be late with.
 */
export const isInOwnCheck = (submittal: Pick<SubmittalResponse, 'reviewSteps'>): boolean =>
  submittal.reviewSteps.some(
    (step) => step.status === 'open' && step.stepKey === 'contractorCheck',
  );

/** The most overdue review first; what has no review date goes last. */
export function mostOverdueFirst<T extends Pick<SubmittalResponse, 'reviewDueOn'>>(
  rows: readonly T[],
): readonly T[] {
  return [...rows].sort((a, b) => (a.reviewDueOn ?? '9999').localeCompare(b.reviewDueOn ?? '9999'));
}

/**
 * Days until the review is due, negative once it is late. `undefined` when there is no review to
 * be late: not sent yet, already answered, or sent before dates were kept.
 */
export function reviewDaysLeft(
  submittal: Pick<SubmittalResponse, 'state' | 'reviewDueOn'>,
  now: Date,
): number | undefined {
  const { state, reviewDueOn } = submittal;
  if (reviewDueOn === null || (state !== 'in_review' && state !== 'submitted')) return undefined;
  return Math.round((Date.parse(reviewDueOn) - Date.parse(uaeDate.format(now))) / DAY_MS);
}

/** Days until what was sent back has to come again, negative once it is late. */
export function resubmissionDaysLeft(
  submittal: Pick<SubmittalResponse, 'state' | 'resubmissionDueOn'>,
  now: Date,
): number | undefined {
  const { state, resubmissionDueOn } = submittal;
  if (resubmissionDueOn === null || (state !== 'returned' && state !== 'rejected'))
    return undefined;
  return Math.round((Date.parse(resubmissionDueOn) - Date.parse(uaeDate.format(now))) / DAY_MS);
}

/** Longest waiting first; what has no open step goes last. */
export function oldestFirst<T extends Pick<SubmittalResponse, 'reviewSteps'>>(
  rows: readonly T[],
  now: Date,
  organisationId: string | null,
): readonly T[] {
  const since = (row: T) => waitingOf(row, now, organisationId)?.since ?? '9999';
  return [...rows].sort((a, b) => since(a).localeCompare(since(b)));
}
