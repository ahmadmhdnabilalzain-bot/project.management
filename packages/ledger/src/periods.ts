/**
 * Periods are calendar months. Months close in order, so the books hold one mark, "closed through",
 * and a gap cannot exist. Dates are `YYYY-MM-DD` UAE calendar days; the caller converts instants.
 */
import { LedgerError } from './errors.js';

/** `YYYY-MM`. Months compare as text. */
export type Month = string;

export interface Calendar {
  readonly firstMonth: Month;
  readonly closedThrough: Month | null;
  /** 1 to 12. */
  readonly yearStartMonth: number;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function checked(month: Month): Month {
  if (!MONTH.test(month)) throw new LedgerError('MONTH_INVALID');
  return month;
}

export function lastDayOf(month: Month): string {
  const [year, number] = checked(month).split('-').map(Number) as [number, number];
  return `${month}-${new Date(Date.UTC(year, number, 0)).getUTCDate()}`;
}

export function monthOf(date: string): Month {
  const month = date.slice(0, 7);
  const ok =
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    MONTH.test(month) &&
    date.slice(8) >= '01' &&
    date <= lastDayOf(month);
  if (!ok) throw new LedgerError('DATE_INVALID');
  return month;
}

function shiftMonth(month: Month, by: number): Month {
  const [year, number] = checked(month).split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

export const nextMonth = (month: Month): Month => shiftMonth(month, 1);

export function openCalendar(firstMonth: Month, yearStartMonth = 1): Calendar {
  if (!Number.isInteger(yearStartMonth) || yearStartMonth < 1 || yearStartMonth > 12) {
    throw new LedgerError('MONTH_INVALID');
  }
  return { firstMonth: checked(firstMonth), closedThrough: null, yearStartMonth };
}

export const firstOpenMonth = (calendar: Calendar): Month =>
  calendar.closedThrough === null ? calendar.firstMonth : nextMonth(calendar.closedThrough);

/** Where a document of `date` is posted: its own month, or the first open one, marked late. */
export function postingMonth(
  calendar: Calendar,
  date: string,
): { readonly month: Month; readonly late: boolean } {
  const month = monthOf(date);
  if (month < calendar.firstMonth) throw new LedgerError('BEFORE_THE_BOOKS');
  const open = firstOpenMonth(calendar);
  return month < open ? { month: open, late: true } : { month, late: false };
}

export function closeMonth(calendar: Calendar, month: Month): Calendar {
  if (month !== firstOpenMonth(calendar)) throw new LedgerError('NOT_THE_NEXT_MONTH');
  return { ...calendar, closedThrough: month };
}

/** Only the last closed month reopens. Who may, and the audit of the reason, are the caller's. */
export function reopenMonth(calendar: Calendar, month: Month, reason: string): Calendar {
  if (month !== calendar.closedThrough) throw new LedgerError('NOT_THE_LAST_CLOSED');
  if (!reason.trim()) throw new LedgerError('REASON_REQUIRED');
  const before = month === calendar.firstMonth ? null : shiftMonth(month, -1);
  return { ...calendar, closedThrough: before };
}

export const isYearEnd = (calendar: Calendar, month: Month): boolean =>
  Number(nextMonth(month).slice(5)) === calendar.yearStartMonth;
