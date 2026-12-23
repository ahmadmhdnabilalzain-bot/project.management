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

const isDayOff = (offset: number, today: string, saturdayWorked: boolean): boolean => {
  const date = dayFrom(today, offset);
  const weekday = asDate(date).getUTCDay();
  return weekday === 0 || (weekday === 6 && !saturdayWorked) || date.endsWith('-01-01');
};

/** The day `offset` from `today`, or the next one worked. */
export function workingDayFrom(offset: number, today: string, saturdayWorked: boolean): number {
  let day = offset;
  while (isDayOff(day, today, saturdayWorked)) day += 1;
  return day;
}

/** For what has already happened, which cannot move towards the future. */
export function workingDayUpTo(offset: number, today: string, saturdayWorked: boolean): number {
  let day = offset;
  while (isDayOff(day, today, saturdayWorked)) day -= 1;
  return day;
}
