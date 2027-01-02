import {
  addDays,
  type CivilDate,
  dubaiDateOf,
  isoWeekday,
  workingDayFrom,
  type WorkingCalendar,
} from '../../platform/calendar/index.js';

/** The weekly run of design 7.2. */
export const BRIEF_RUN_TIME = '07:00';

/** The UAE keeps UTC+4 all year, so the offset is part of the text. */
const inDubai = (day: CivilDate, time: string): Date => new Date(`${day}T${time}:00+04:00`);

const mondayOf = (day: CivilDate): CivilDate => addDays(day, 1 - isoWeekday(day));

/** "What changed" covers from Monday 00:00 of the week before to the instant of reading. */
export function briefPeriodFrom(now: Date): CivilDate {
  return addDays(mondayOf(dubaiDateOf(now)), -7);
}

/**
 * The next run after `after`: Monday at 07:00 in Dubai, moved to the next working day when the
 * Monday is not one. The delivery engine that calls this is not built yet (dashboards design 6.2).
 */
export function nextBriefRun(after: Date, calendar: WorkingCalendar): Date {
  const runOf = (monday: CivilDate) => inDubai(workingDayFrom(calendar, monday), BRIEF_RUN_TIME);
  let monday = mondayOf(dubaiDateOf(after));
  // A holiday can move a run into the week that follows its Monday, so look one week back.
  monday = addDays(monday, -7);
  while (runOf(monday) <= after) monday = addDays(monday, 7);
  return runOf(monday);
}
