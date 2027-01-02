import { PayrollError } from './errors.js';

/** A calendar date in the UAE, `YYYY-MM-DD`. */
export type IsoDate = string;

export interface DateRange {
  readonly from: IsoDate;
  /** Last day of the range, included. */
  readonly to: IsoDate;
}

export const MINUTES_PER_DAY = 1440;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = MINUTES_PER_DAY * MS_PER_MINUTE;
/** The UAE is UTC+4 all year. */
const UAE_OFFSET_MINUTES = 240;

export function dayNumber(date: IsoDate): number {
  if (!isCalendarDate(date)) throw new PayrollError('date', `is not a calendar date: ${date}`);
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** False for text of another shape and for a day no calendar has, such as 30 February. */
export function isCalendarDate(date: string): boolean {
  const ms = Date.parse(`${date}T00:00:00.000Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

export function dateOfDayNumber(day: number): IsoDate {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return dateOfDayNumber(dayNumber(date) + days);
}

/** Minutes of UAE wall-clock time since 1970-01-01, seconds dropped. */
export function uaeMinute(instant: string): number {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) throw new PayrollError('instant', `is not a time: ${instant}`);
  return Math.floor(ms / MS_PER_MINUTE) + UAE_OFFSET_MINUTES;
}

export function isWithin(date: IsoDate, range: DateRange): boolean {
  return date >= range.from && date <= range.to;
}

/** The same day of the month, `months` later; the last day of the month when it has no such day. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const start = new Date(dayNumber(date) * MS_PER_DAY);
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(start.getUTCDate(), lastDay)))
    .toISOString()
    .slice(0, 10);
}

/** Every date of the month `YYYY-MM`, in order. */
export function datesOfMonth(month: string): IsoDate[] {
  const first = dayNumber(`${month}-01`);
  const next = dayNumber(addMonths(`${month}-01`, 1));
  return Array.from({ length: next - first }, (_, index) => dateOfDayNumber(first + index));
}
