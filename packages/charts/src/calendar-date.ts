import { ChartDataError } from './errors.js';

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` to the epoch milliseconds of that day's UTC midnight. Rejects `2026-02-30`. */
export function parseCalendarDate(value: string, context: string): number {
  const match = CALENDAR_DATE.exec(value);
  if (match) {
    const epochMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (new Date(epochMs).toISOString().startsWith(value)) return epochMs;
  }
  throw new ChartDataError('CHART_INVALID_DATE', `${context} is not a calendar date (YYYY-MM-DD)`);
}
