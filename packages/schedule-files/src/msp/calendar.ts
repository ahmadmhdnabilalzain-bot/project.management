/** Project calendars: a week of day types, dated exceptions, and inheritance from a base. */
import { fromEpochDay, toEpochDay, type IsoDate } from '@pm/progress';
import { ScheduleFileError } from '../errors.js';
import type { Report } from '../faults.js';
import { FILE_LIMITS } from '../limits.js';
import type { FileCalendar } from '../model.js';
import { dayOf, textOf } from '../values.js';
import { child, childrenOf, value, type XmlElement } from './tree.js';

interface Pattern {
  /** ISO weekday to whether it is worked, only for the days the calendar states. */
  readonly week: Map<number, boolean>;
  readonly dates: Map<IsoDate, boolean>;
}

/** Day types are numbered from Sunday (1); ISO from Monday. */
const isoOf = (dayType: number): number => ((dayType + 5) % 7) + 1;

/** `budget` is how many more days the calendar may still write out. */
function periodOf(
  element: XmlElement | undefined,
  ref: string,
  report: Report,
  budget: { days: number },
): IsoDate[] {
  const from = dayOf(value(element, 'FromDate'));
  const to = dayOf(value(element, 'ToDate'));
  if (from === undefined || to === undefined || to < from) {
    report.fault('Calendar', ref, 'TimePeriod');
    return [];
  }
  const length = toEpochDay(to) - toEpochDay(from) + 1;
  // Counted before the days are written out: the same period repeated costs the same again.
  budget.days -= length;
  if (budget.days < 0) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'A calendar has too many exception days.');
  }
  return Array.from({ length }, (_, i) => fromEpochDay(toEpochDay(from) + i));
}

function assertDates(dates: Pattern['dates']): void {
  if (dates.size > FILE_LIMITS.calendarDates) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'A calendar has too many exceptions.');
  }
}

function ownPattern(calendar: XmlElement, ref: string, report: Report): Pattern {
  const pattern: Pattern = { week: new Map(), dates: new Map() };
  const budget = { days: FILE_LIMITS.calendarDates as number };
  const except = (element: XmlElement, working: boolean): void => {
    for (const day of periodOf(child(element, 'TimePeriod'), ref, report, budget)) {
      pattern.dates.set(day, working);
    }
  };
  for (const day of childrenOf(child(calendar, 'WeekDays'), 'WeekDay')) {
    const type = Number(value(day, 'DayType'));
    const working = value(day, 'DayWorking') === '1';
    // Type 0 is the older way to write a dated exception.
    if (type === 0) except(day, working);
    else if (Number.isInteger(type) && type >= 1 && type <= 7) {
      pattern.week.set(isoOf(type), working);
    } else report.fault('Calendar', ref, 'DayType');
  }
  for (const exception of childrenOf(child(calendar, 'Exceptions'), 'Exception')) {
    except(exception, value(exception, 'DayWorking') === '1');
  }
  return pattern;
}

/** Every calendar of the file by its UID, with what it inherits filled in. */
export function readCalendars(
  project: XmlElement,
  hoursPerDay: number,
  report: Report,
): Map<string, FileCalendar> {
  const listed = childrenOf(child(project, 'Calendars'), 'Calendar');
  if (listed.length > FILE_LIMITS.calendars) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many calendars.');
  }
  const elements = new Map(listed.map((c) => [value(c, 'UID'), c]));
  const resolved = new Map<string, Pattern>();
  const resolve = (key: string, seen: ReadonlySet<string>): Pattern => {
    const done = resolved.get(key);
    if (done !== undefined) return done;
    const element = elements.get(key);
    if (element === undefined) return { week: new Map(), dates: new Map() };
    if (seen.has(key) || seen.size > FILE_LIMITS.depth) {
      throw new ScheduleFileError('FILE_MALFORMED', 'Calendars are based on each other.');
    }
    const base = resolve(value(element, 'BaseCalendarUID'), new Set([...seen, key]));
    const own = ownPattern(element, key, report);
    const merged = {
      week: new Map([...base.week, ...own.week]),
      dates: new Map([...base.dates, ...own.dates]),
    };
    // Inheritance adds up: without this a chain of calendars multiplies the dates.
    assertDates(merged.dates);
    resolved.set(key, merged);
    return merged;
  };
  return new Map(
    [...elements].map(([key, element]) => {
      const { week, dates } = resolve(key, new Set());
      // A day nobody states follows the usual week of the product: Saturday and Sunday off.
      const weekdaysOff = [1, 2, 3, 4, 5, 6, 7].filter((day) => !(week.get(day) ?? day <= 5));
      if (weekdaysOff.length > 6) report.fault('Calendar', key, 'WeekDays');
      const datesWhere = (working: boolean): IsoDate[] =>
        [...dates]
          .filter(([, worked]) => worked === working)
          .map(([day]) => day)
          .sort();
      return [
        key,
        {
          key,
          name: textOf(value(element, 'Name')),
          weekdaysOff,
          holidays: datesWhere(false),
          extraWorkingDays: datesWhere(true),
          hoursPerDay,
        },
      ];
    }),
  );
}
