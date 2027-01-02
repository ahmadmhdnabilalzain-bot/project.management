/** How XER writes a value of the model. */
import { toEpochDay, type IsoDate } from '@pm/progress';
import { ScheduleFileError } from '../errors.js';
import type { ActivityKind, FileCalendar, FileConstraints } from '../model.js';

export const TASK_TYPES: Readonly<Record<ActivityKind, string>> = {
  task: 'TT_Task',
  start_milestone: 'TT_Mile',
  finish_milestone: 'TT_FinMile',
};

/** A day in a date field: the time the field already had stays. */
export const dateText = (day: IsoDate | null, was: string, fallback: '08:00' | '17:00'): string =>
  day === null ? '' : `${day}${was.length > 10 ? was.slice(10) : ` ${fallback}`}`;

export const hoursText = (days: number, hoursPerDay: number): string =>
  String(Math.round(days * hoursPerDay * 100) / 100);

export interface ConstraintPair {
  readonly type: string;
  readonly date: IsoDate;
}

/** A start or a finish: the same day both ways is "on", otherwise each bound by itself. */
function pairs(
  names: readonly [on: string, after: string, before: string],
  after: IsoDate | null,
  before: IsoDate | null,
): ConstraintPair[] {
  const [on, notEarlier, notLater] = names;
  if (after !== null && after === before) return [{ type: on, date: after }];
  return [
    ...(after === null ? [] : [{ type: notEarlier, date: after }]),
    ...(before === null ? [] : [{ type: notLater, date: before }]),
  ];
}

export function constraintPairs(bounds: FileConstraints): ConstraintPair[] {
  const found = [
    ...pairs(['CS_MSO', 'CS_MSOA', 'CS_MSOB'], bounds.startNoEarlierThan, bounds.startNoLaterThan),
    ...pairs(
      ['CS_MEO', 'CS_MEOA', 'CS_MEOB'],
      bounds.finishNoEarlierThan,
      bounds.finishNoLaterThan,
    ),
  ];
  if (found.length > 2) {
    throw new ScheduleFileError(
      'FILE_CANNOT_HOLD',
      'An activity has more constraints than the file holds.',
    );
  }
  return found;
}

const shiftOf = (hours: number): string => {
  // One shift of that length, from 08:00 where the day is long enough.
  const start = hours > 16 ? 0 : 8;
  const minutes = Math.round((start + hours) * 60) % (24 * 60);
  const two = (value: number): string => String(value).padStart(2, '0');
  const finish = `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
  return `(0||0(s|${two(start)}:00|f|${finish})())`;
};

/** `clndr_data` of a week and its dated exceptions. Shifts of the day are one block. */
export function calendarData(calendar: FileCalendar): string {
  const shift = shiftOf(calendar.hoursPerDay);
  const off = new Set(calendar.weekdaysOff);
  // The file numbers days from Sunday (1); ISO from Monday.
  const week = [7, 1, 2, 3, 4, 5, 6]
    .map((iso, index) => `(0||${index + 1}()(${off.has(iso) ? '' : shift}))`)
    .join('');
  const serial = (day: IsoDate): number => toEpochDay(day) - toEpochDay('1899-12-30');
  const dated = [
    ...calendar.holidays.map((day) => ({ day, hours: '' })),
    ...calendar.extraWorkingDays.map((day) => ({ day, hours: shift })),
  ]
    .map(({ day, hours }, index) => `(0||${index}(d|${serial(day)})(${hours}))`)
    .join('');
  return `(0||CalendarData()((0||DaysOfWeek()(${week}))(0||Exceptions()(${dated}))))`;
}
