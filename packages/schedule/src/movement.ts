import type { IsoDate } from '@pm/progress';
import type { CalendarInput } from './types.js';
import { dayOf, WorkDays } from './work-days.js';

/**
 * How many working days of a calendar a date moved, later positive. A date that is no working day
 * of the calendar counts as the next one that is. Built once per calendar, then asked often.
 */
export function movementOn(calendar: CalendarInput): (from: IsoDate, to: IsoDate) => number {
  const workDays = new WorkDays(calendar);
  return (from, to) => workDays.position(dayOf(to)) - workDays.position(dayOf(from));
}
