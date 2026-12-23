/**
 * The working days of the demo tower (the fact sheet, `demo-tower-facts.md`): the site works Monday
 * to Saturday, the offices Monday to Friday, and nobody works on 1 January. Days are `YYYY-MM-DD`.
 */
import { dayFrom } from '../seed';
import { isDayOff } from '../working-days';

export type Calendar = 'site' | 'office';

/** The showcase's one rule for days off, asked from the other side. */
export const isWorkingDay = (day: string, calendar: Calendar): boolean =>
  !isDayOff(day, calendar === 'site');

/** The day itself when it is a working one, otherwise the last working day before it. */
export function onWorkingDay(day: string, calendar: Calendar): string {
  let current = day;
  while (!isWorkingDay(current, calendar)) current = dayFrom(current, -1);
  return current;
}

/** The latest `count` site days up to `today`, oldest first: one for each attendance letter. */
export function siteDaysUpTo(today: string, count: number): string[] {
  const days: string[] = [];
  let current = onWorkingDay(today, 'site');
  while (days.length < count) {
    days.unshift(current);
    current = onWorkingDay(dayFrom(current, -1), 'site');
  }
  return days;
}
