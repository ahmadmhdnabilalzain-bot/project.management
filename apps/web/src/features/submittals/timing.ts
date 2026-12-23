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

/** Longest waiting first; what has no open step goes last. */
export function oldestFirst<T extends Pick<SubmittalResponse, 'reviewSteps'>>(
  rows: readonly T[],
  now: Date,
  organisationId: string | null,
): readonly T[] {
  const since = (row: T) => waitingOf(row, now, organisationId)?.since ?? '9999';
  return [...rows].sort((a, b) => since(a).localeCompare(since(b)));
}
