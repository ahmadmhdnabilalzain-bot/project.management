/**
 * Books held in memory, composed from the rules of `entry`, `periods` and `year-end`. Every act
 * returns new books and leaves the old ones as they were; a posted entry is frozen. A caller with
 * a database applies the same rule functions to its rows and states the uniqueness of numbers and
 * sources as constraints.
 */
import type { Chart } from './chart.js';
import {
  draftProblems,
  isApproved,
  reversedLines,
  type Draft,
  type Line,
  type Source,
} from './entry.js';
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

/** A copy to the bottom, so that what a caller still holds cannot change the books. */
const frozenLine = ({ foreign, ...line }: Line): Line =>
  Object.freeze({ ...line, ...(foreign && { foreign: Object.freeze({ ...foreign }) }) });

function append(ledger: Ledger, entry: Unnumbered): Posted {
  const posted: PostedEntry = Object.freeze({
    ...entry,
    ...postingMonth(ledger.calendar, entry.date),
    number: ledger.entries.length + 1,
    lines: Object.freeze(entry.lines.map(frozenLine)),
  });
  return { entry: posted, ledger: { ...ledger, entries: [...ledger.entries, posted] } };
}

function requirePeople({ preparedBy, postedBy }: People): void {
  if (!preparedBy.trim() || !postedBy.trim()) throw new LedgerError('PERSON_REQUIRED');
}

/** The two are compared without surrounding blanks; a caller passes authenticated user ids. */
function requireTwoPeople(people: People): void {
  requirePeople(people);
  if (people.preparedBy.trim() === people.postedBy.trim()) throw new LedgerError('SAME_PERSON');
}

const isReversed = (ledger: Ledger, number: number): boolean =>
  ledger.entries.some((entry) => entry.reverses === number);

const holdsSource = (ledger: Ledger, source: Source): boolean =>
  ledger.entries.some(
    (entry) =>
      entry.reverses === undefined &&
      entry.source?.type === source.type &&
      entry.source.id === source.id &&
      entry.source.event === source.event &&
      !isReversed(ledger, entry.number),
  );

const isLaterYearClosed = (ledger: Ledger, month: Month): boolean =>
  ledger.entries.some(
    (e) =>
      e.closing && e.reverses === undefined && e.month > month && !isReversed(ledger, e.number),
  );

export function post(ledger: Ledger, draft: Draft, postedBy: string): Posted {
  const problems = draftProblems(ledger.chart, draft);
  if (!draft.preparedBy.trim() || !postedBy.trim()) problems.push({ code: 'PERSON_REQUIRED' });
  if (problems.length > 0) throw new LedgerError('ENTRY_INVALID', problems);
  // Named one by one: whatever else the object carries stays out of the books.
  const { date, memo, preparedBy, lines, source } = draft;
  if (!source) requireTwoPeople({ preparedBy, postedBy });
  else if (!isApproved(source)) throw new LedgerError('SOURCE_NOT_APPROVED');
  else if (holdsSource(ledger, source)) throw new LedgerError('SOURCE_ALREADY_POSTED');
  return append(ledger, {
    date,
    memo,
    preparedBy,
    lines,
    postedBy,
    closing: false,
    ...(source && { source: Object.freeze({ ...source }) }),
  });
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
  if (original.closing) {
    if (isLaterYearClosed(ledger, original.month)) {
      throw new LedgerError('A_LATER_YEAR_IS_CLOSED');
    }
    // Anywhere else it would move the result into another year; a closed month is reopened first.
    if (month !== original.month) throw new LedgerError('YEAR_END_MONTH_ONLY');
  }
  const { date, reason, preparedBy, postedBy } = about;
  return append(ledger, {
    date,
    reason,
    preparedBy,
    postedBy,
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
  // Its closing entry took the balances up to its own end, these included.
  if (isLaterYearClosed(ledger, month)) throw new LedgerError('A_LATER_YEAR_IS_CLOSED');
  const lines = closingLines(ledger.chart, netBalances(ledger, month));
  requireTwoPeople(people);
  const { preparedBy, postedBy } = people;
  const memo = `Year end ${month}`;
  return append(ledger, { preparedBy, postedBy, date, memo, lines, closing: true });
}

export const closePeriod = (ledger: Ledger, month: Month): Ledger => ({
  ...ledger,
  calendar: closeMonth(ledger.calendar, month),
});

export const reopenPeriod = (ledger: Ledger, month: Month, reason: string): Ledger => ({
  ...ledger,
  calendar: reopenMonth(ledger.calendar, month, reason),
});
