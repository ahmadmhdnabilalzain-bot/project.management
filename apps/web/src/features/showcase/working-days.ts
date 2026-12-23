/**
 * Which days a company works. The developer and the consultants rest on Saturday and Sunday; a
 * site works on Saturday. Nobody works on a Sunday or on 1 January. The data counts days from
 * today, so a due day or a check can land on a day off: it moves to the next day worked by the one
 * who has to act.
 */
import { asDate, dayFrom } from './seed';

/** Company types that are on site, and so work on Saturday. */
const SITE_TYPES = new Set([
  'main_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
  'supplier',
  'testing_lab',
]);

export const worksSaturday = (partyType: string | undefined): boolean =>
  SITE_TYPES.has(partyType ?? '');

/** Whether a company of that week rests on `date`: the one rule of the showcase. */
export function isDayOff(date: string, saturdayWorked: boolean): boolean {
  const weekday = asDate(date).getUTCDay();
  return weekday === 0 || (weekday === 6 && !saturdayWorked) || date.endsWith('-01-01');
}

/** The day `offset` from `today`, or the next one worked. */
export function workingDayFrom(offset: number, today: string, saturdayWorked: boolean): number {
  let day = offset;
  while (isDayOff(dayFrom(today, day), saturdayWorked)) day += 1;
  return day;
}

/** For what has already happened, which cannot move towards the future. */
export function workingDayUpTo(offset: number, today: string, saturdayWorked: boolean): number {
  let day = offset;
  while (isDayOff(dayFrom(today, day), saturdayWorked)) day -= 1;
  return day;
}

/**
 * Moves each `day` and `*_day` to a working day of the one who acts, before `resolveSeed`: the
 * past further back and the future further on, so that nothing changes side of today and the
 * order of a record's dates stays. `site` is the site's week, Monday to Saturday.
 */
export function onWorkingDays(value: unknown, today: string, week: 'office' | 'site'): unknown {
  if (Array.isArray(value)) return value.map((item) => onWorkingDays(item, today, week));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (!/^(.*_)?day$/.test(key) || !Number.isInteger(item)) {
        return [key, onWorkingDays(item, today, week)];
      }
      let offset = item as number;
      const step = offset < 0 ? -1 : 1;
      while (isDayOff(dayFrom(today, offset), week === 'site')) offset += step;
      return [key, offset];
    }),
  );
}
