/** Project calendars: a week of day types, dated exceptions, and inheritance from a base. */
import { fromEpochDay, toEpochDay, type IsoDate } from '@pm/progress';
import { ScheduleFileError } from '../errors.js';
import { refOf, type Report } from '../faults.js';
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

/** The first and last day of a period, empty when it is not one. */
function periodOf(element: XmlElement | undefined, ref: string, report: Report): IsoDate[] {
  const from = dayOf(value(element, 'FromDate'));
  const to = dayOf(value(element, 'ToDate'));
  if (from === undefined || to === undefined || to < from) {
    report.fault('Calendar', ref, 'TimePeriod');
    return [];
  }
  return [from, to];
}

/** What may still be expanded: by one calendar, and by the file as a whole. */
interface Budget {
  days: number;
  readonly file: { days: number };
}

/**
 * Charges `count` days or years before they are looked at: the same period repeated costs the
 * same again, whether or not its days are kept.
 */
function spend(budget: Budget, count: number): void {
  const cost = Math.max(count, 1);
  budget.days -= cost;
  budget.file.days -= cost;
  if (budget.days < 0 || budget.file.days < 0) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The calendars have too many exception days.');
  }
}

/** `Type` of an exception: none or "no type" is the whole period, once. */
const ONCE = new Set(['', '9']);
const DAILY = '1';
const YEARLY_BY_DATE = '2';

const yearOf = (day: IsoDate): number => Number(day.slice(0, 4));

/** The same day of each year of the period; 29 February only where there is one. */
function yearly(from: IsoDate, to: IsoDate): IsoDate[] {
  const first = yearOf(from);
  return Array.from({ length: yearOf(to) - first + 1 }, (_, i) =>
    dayOf(`${first + i}${from.slice(4)}`),
  ).filter((day): day is IsoDate => day !== undefined && day <= to);
}

/** Whether the stated day and month of a yearly exception are those its period begins on. */
function startsOnItsDay(element: XmlElement, from: IsoDate): boolean {
  const states = (name: string, expected: number): boolean =>
    value(element, name) === '' || Number(value(element, name)) === expected;
  // `Month` counts from 0.
  return (
    states('MonthDay', Number(from.slice(8, 10))) && states('Month', Number(from.slice(5, 7)) - 1)
  );
}

/** The days of one dated exception. A recurrence that is not understood is a fault. */
function daysOf(element: XmlElement, ref: string, report: Report, budget: Budget): IsoDate[] {
  const [from, to] = periodOf(child(element, 'TimePeriod'), ref, report);
  if (from === undefined || to === undefined) return [];
  const type = value(element, 'Type');
  const every = Number(value(element, 'Period') || '1');
  const stated = value(element, 'Occurrences');
  const occurrences = stated === '' ? Infinity : Number(stated);
  const whole = Number.isInteger(every) && every >= 1 && occurrences >= 1;
  if (whole && (type === DAILY || (ONCE.has(type) && every === 1))) {
    const length = toEpochDay(to) - toEpochDay(from) + 1;
    const count = Math.min(Math.ceil(length / every), occurrences);
    spend(budget, count);
    return Array.from({ length: count }, (_, i) => fromEpochDay(toEpochDay(from) + i * every));
  }
  if (whole && type === YEARLY_BY_DATE && every === 1 && startsOnItsDay(element, from)) {
    spend(budget, yearOf(to) - yearOf(from) + 1);
    return yearly(from, to).slice(0, occurrences);
  }
  report.fault('Calendar', ref, 'Type');
  return [];
}

function assertDates(dates: Pattern['dates']): void {
  if (dates.size > FILE_LIMITS.calendarDates) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'A calendar has too many exceptions.');
  }
}

function ownPattern(
  calendar: XmlElement,
  ref: string,
  report: Report,
  file: Budget['file'],
): Pattern {
  const pattern: Pattern = { week: new Map(), dates: new Map() };
  const budget: Budget = { days: FILE_LIMITS.calendarDates, file };
  const except = (element: XmlElement, working: boolean): void => {
    for (const day of daysOf(element, ref, report, budget)) {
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
  report.unique(
    listed,
    (c) => value(c, 'UID'),
    (c, n) => ['Calendar', refOf(value(c, 'UID'), n), 'UID'],
  );
  const elements = new Map(listed.map((c) => [value(c, 'UID'), c]));
  const resolved = new Map<string, Pattern>();
  const file = { days: FILE_LIMITS.calendarDatesInFile as number };
  const resolve = (key: string, seen: ReadonlySet<string>): Pattern => {
    const done = resolved.get(key);
    if (done !== undefined) return done;
    const element = elements.get(key);
    if (element === undefined) return { week: new Map(), dates: new Map() };
    if (seen.has(key) || seen.size > FILE_LIMITS.depth) {
      throw new ScheduleFileError('FILE_MALFORMED', 'Calendars are based on each other.');
    }
    const base = resolve(value(element, 'BaseCalendarUID'), new Set([...seen, key]));
    const own = ownPattern(element, refOf(key, 0), report, file);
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
      if (weekdaysOff.length > 6) report.fault('Calendar', refOf(key, 0), 'WeekDays');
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
