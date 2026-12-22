import { addDays, type CivilDate, civilDate } from '../../../platform/calendar/index.js';

/** The part of iCalendar RRULE a meeting series uses: every N weeks or every N months. */
export const RECURRENCE_PATTERN = /^FREQ=(WEEKLY|MONTHLY)(;INTERVAL=([1-9]|1[0-2]))?$/;

export interface Recurrence {
  readonly frequency: 'WEEKLY' | 'MONTHLY';
  readonly interval: number;
}

export function parseRecurrence(rule: string): Recurrence {
  const match = RECURRENCE_PATTERN.exec(rule);
  if (match === null) throw new RangeError('Not a supported recurrence rule.');
  return {
    frequency: match[1] === 'WEEKLY' ? 'WEEKLY' : 'MONTHLY',
    interval: Number(match[3] ?? 1),
  };
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** The same day of the month `months` later; a shorter month ends the series day on its last day. */
function addMonths(date: CivilDate, months: number): CivilDate {
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return civilDate(`${nextYear}-${pad(nextMonth)}-${pad(Math.min(day, lastDay))}`);
}

/**
 * The n-th occurrence of a series that starts on `first` (n = 0). Counted from the first date, not
 * from the previous one, so a short month does not move every later meeting.
 */
export function occurrence(first: CivilDate, rule: Recurrence, n: number): CivilDate {
  return rule.frequency === 'WEEKLY'
    ? addDays(first, 7 * rule.interval * n)
    : addMonths(first, rule.interval * n);
}

/** The first occurrence strictly after `after`. */
export function nextOccurrence(first: CivilDate, rule: Recurrence, after: CivilDate): CivilDate {
  for (let n = 0; ; n += 1) {
    const date = occurrence(first, rule, n);
    if (date > after) return date;
  }
}
