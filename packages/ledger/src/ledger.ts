/**
 * Books held in memory, composed from the rules of `entry`, `periods` and `year-end`. Every act
 * returns new books and leaves the old ones as they were; a posted entry is frozen. A caller with
 * a database applies the same rule functions to its rows and states the uniqueness of numbers and
 * sources as constraints.
 */
import type { Chart } from './chart.js';
import { draftProblems, reversedLines, type Draft, type Line, type Source } from './entry.js';
import { LedgerError } from './errors.js';
import {
  closeMonth,
  isYearEnd,
  lastDayOf,
  postingMonth,
  reopenMonth,
  type Calendar,
  type Month,
} from './periods.js';
import { netBalances } from './reports.js';
import { closingLines } from './year-end.js';

export interface PostedEntry {
  readonly number: number;
  readonly date: string;
  readonly month: Month;
  /** Dated in a month that was already closed. */
  readonly late: boolean;
  readonly memo: string;
  readonly preparedBy: string;
  readonly postedBy: string;
  readonly lines: readonly Line[];
  readonly source?: Source;
  readonly reverses?: number;
  readonly reason?: string;
  /** A year-end entry, or the reversal of one: statements of a result leave it out. */
  readonly closing: boolean;
}

export interface Ledger {
  readonly chart: Chart;
  readonly calendar: Calendar;
  readonly entries: readonly PostedEntry[];
}

export interface Posted {
  readonly ledger: Ledger;
  readonly entry: PostedEntry;
}

export interface People {
  readonly preparedBy: string;
  readonly postedBy: string;
}

export const openLedger = (chart: Chart, calendar: Calendar): Ledger => ({
  chart,
  calendar,
  entries: [],
});

type Unnumbered = Omit<PostedEntry, 'number' | 'month' | 'late'>;

function append(ledger: Ledger, entry: Unnumbered): Posted {
  const posted: PostedEntry = Object.freeze({
    ...entry,
    ...postingMonth(ledger.calendar, entry.date),
    number: ledger.entries.length + 1,
    lines: Object.freeze(entry.lines.map((line) => Object.freeze({ ...line }))),
  });
  return { entry: posted, ledger: { ...ledger, entries: [...ledger.entries, posted] } };
}

function requireTwoPeople({ preparedBy, postedBy }: People): void {
  if (preparedBy === postedBy) throw new LedgerError('SAME_PERSON');
}

const isReversed = (ledger: Ledger, number: number): boolean =>
  ledger.entries.some((entry) => entry.reverses === number);

const holdsSource = (ledger: Ledger, source: Source): boolean =>
  ledger.entries.some(
    (entry) =>
      entry.reverses === undefined &&
      entry.source?.type === source.type &&
      entry.source.id === source.id &&
      !isReversed(ledger, entry.number),
  );

export function post(ledger: Ledger, draft: Draft, postedBy: string): Posted {
  const problems = draftProblems(ledger.chart, draft);
  if (!draft.preparedBy.trim() || !postedBy.trim()) problems.push({ code: 'PERSON_REQUIRED' });
  if (problems.length > 0) throw new LedgerError('ENTRY_INVALID', problems);
  if (!draft.source) requireTwoPeople({ preparedBy: draft.preparedBy, postedBy });
  else if (holdsSource(ledger, draft.source)) throw new LedgerError('SOURCE_ALREADY_POSTED');
  return append(ledger, { ...draft, postedBy, closing: false });
}

export function reverse(
  ledger: Ledger,
  number: number,
  about: People & { readonly date: string; readonly reason: string },
): Posted {
  const original = ledger.entries.find((entry) => entry.number === number);
  if (!original) throw new LedgerError('UNKNOWN_ENTRY');
  if (original.reverses !== undefined) throw new LedgerError('IS_A_REVERSAL');
  if (isReversed(ledger, number)) throw new LedgerError('ALREADY_REVERSED');
  if (!about.reason.trim()) throw new LedgerError('REASON_REQUIRED');
  requireTwoPeople(about);
  const { month } = postingMonth(ledger.calendar, about.date);
  if (about.date < original.date || month < original.month) {
    throw new LedgerError('REVERSAL_BEFORE_ENTRY');
  }
  return append(ledger, {
    ...about,
    memo: original.memo,
    // The accounts were checked when the entry was posted, and may have been closed since.
    lines: reversedLines(original.lines),
    reverses: number,
    closing: original.closing,
    ...(original.source && { source: original.source }),
  });
}

export function closeYear(ledger: Ledger, month: Month, people: People): Posted {
  if (!isYearEnd(ledger.calendar, month)) throw new LedgerError('NOT_A_YEAR_END');
  const date = lastDayOf(month);
  if (postingMonth(ledger.calendar, date).late) throw new LedgerError('MONTH_CLOSED');
  const laterYear = ledger.entries.some(
    (e) =>
      e.closing && e.reverses === undefined && e.month > month && !isReversed(ledger, e.number),
  );
  // Its closing entry took the balances up to its own end, these included.
  if (laterYear) throw new LedgerError('A_LATER_YEAR_IS_CLOSED');
  const lines = closingLines(ledger.chart, netBalances(ledger, month));
  requireTwoPeople(people);
  return append(ledger, { ...people, date, memo: `Year end ${month}`, lines, closing: true });
}

export const closePeriod = (ledger: Ledger, month: Month): Ledger => ({
  ...ledger,
  calendar: closeMonth(ledger.calendar, month),
});

export const reopenPeriod = (ledger: Ledger, month: Month, reason: string): Ledger => ({
  ...ledger,
  calendar: reopenMonth(ledger.calendar, month, reason),
});
