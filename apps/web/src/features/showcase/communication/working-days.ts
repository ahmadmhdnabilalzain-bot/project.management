/**
 * Which days a company works. The developer and the consultants rest on Saturday and Sunday; a
 * site works on Saturday. The data counts days from today, so a due day or a check can land on a
 * day off: it moves to the next day worked by the one who has to act.
 */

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

/** `weekday` of today: 0 is Sunday. */
const isDayOff = (offset: number, weekday: number, saturdayWorked: boolean): boolean => {
  const day = (((weekday + offset) % 7) + 7) % 7;
  return day === 0 || (day === 6 && !saturdayWorked);
};

export function workingDayFrom(offset: number, weekday: number, saturdayWorked: boolean): number {
  let day = offset;
  while (isDayOff(day, weekday, saturdayWorked)) day += 1;
  return day;
}

/** For what has already happened, which cannot move towards the future. */
export function workingDayUpTo(offset: number, weekday: number, saturdayWorked: boolean): number {
  let day = offset;
  while (isDayOff(day, weekday, saturdayWorked)) day -= 1;
  return day;
}
