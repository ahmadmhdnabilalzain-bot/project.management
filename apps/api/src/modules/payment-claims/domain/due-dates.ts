/** Due dates and lateness (design section 3). */
import { civilDate, type CivilDate, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import {
  type WorkingCalendar,
  workingDayFrom,
} from '../../../platform/calendar/working-calendar.js';

/** How long before the due date the first notice goes out (spec 05: a setting, default 7). */
export const REMIND_DAYS_BEFORE = 7;

const DAY_MS = 86_400_000;

/** A date on a day off moves to the next working day. */
export const dueOnWorkingDay = (calendar: WorkingCalendar, entered: string): CivilDate =>
  workingDayFrom(calendar, civilDate(entered));

/** Calendar days from the due date to today in the UAE; 0 until it has passed, and once paid. */
export function daysLate(dueOn: string | null, stage: string, now: Date): number {
  if (dueOn === null || stage === 'paid' || stage === 'draft') return 0;
  const days = (Date.parse(dubaiDateOf(now)) - Date.parse(dueOn)) / DAY_MS;
  return Math.max(0, Math.round(days));
}
