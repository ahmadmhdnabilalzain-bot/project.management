/**
 * The working days of the demo tower (the fact sheet, `demo-tower-facts.md`): the site works Monday
 * to Saturday, the offices Monday to Friday, and nobody works on 1 January. Days are `YYYY-MM-DD`.
 */
import { dayFrom } from '../seed';

export type Calendar = 'site' | 'office';

export function isWorkingDay(day: string, calendar: Calendar): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const weeklyOff = weekday === 0 || (calendar === 'office' && weekday === 6);
  return !weeklyOff && !day.endsWith('-01-01');
}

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
