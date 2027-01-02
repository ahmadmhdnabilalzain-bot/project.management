/** How Project XML writes a value of the model. */
import type { IsoDate } from '@pm/progress';
import { ScheduleFileError } from '../errors.js';
import type { FileCalendar, FileConstraints } from '../model.js';
import { escape } from './xml.js';

/** `DurationFormat` of elapsed time, certain and estimated: its hours are of the whole day. */
export const ELAPSED_FORMATS = new Set(['4', '6', '8', '10', '12', '36', '38', '40', '42', '44']);
/** `DurationFormat` of working days. */
export const WORKING_DAYS = '7';

/** The elements of a `Task` in the order of the official schema (mspdi_pj12.xsd). */
export const TASK_ORDER = [
  'UID',
  'ID',
  'Name',
  'Type',
  'IsNull',
  'CreateDate',
  'Contact',
  'WBS',
  'WBSLevel',
  'OutlineNumber',
  'OutlineLevel',
  'Priority',
  'Start',
  'Finish',
  'Duration',
  'DurationFormat',
  'Work',
  'Stop',
  'Resume',
  'ResumeValid',
  'EffortDriven',
  'Recurring',
  'OverAllocated',
  'Estimated',
  'Milestone',
  'Summary',
  'Critical',
  'IsSubproject',
  'IsSubprojectReadOnly',
  'SubprojectName',
  'ExternalTask',
  'ExternalTaskProject',
  'EarlyStart',
  'EarlyFinish',
  'LateStart',
  'LateFinish',
  'StartVariance',
  'FinishVariance',
  'WorkVariance',
  'FreeSlack',
  'TotalSlack',
  'FixedCost',
  'FixedCostAccrual',
  'PercentComplete',
  'PercentWorkComplete',
  'Cost',
  'OvertimeCost',
  'OvertimeWork',
  'ActualStart',
  'ActualFinish',
  'ActualDuration',
  'ActualCost',
  'ActualOvertimeCost',
  'ActualWork',
  'ActualOvertimeWork',
  'RegularWork',
  'RemainingDuration',
  'RemainingCost',
  'RemainingWork',
  'RemainingOvertimeCost',
  'RemainingOvertimeWork',
  'ACWP',
  'CV',
  'ConstraintType',
  'CalendarUID',
  'ConstraintDate',
  'Deadline',
  'LevelAssignments',
  'LevelingCanSplit',
  'LevelingDelay',
  'LevelingDelayFormat',
  'PreLeveledStart',
  'PreLeveledFinish',
  'Hyperlink',
  'HyperlinkAddress',
  'HyperlinkSubAddress',
  'IgnoreResourceCalendar',
  'Notes',
  'HideBar',
  'Rollup',
  'BCWS',
  'BCWP',
  'PhysicalPercentComplete',
  'EarnedValueMethod',
  'PredecessorLink',
  'ActualWorkProtected',
  'ActualOvertimeWorkProtected',
  'ExtendedAttribute',
  'Baseline',
  'OutlineCode',
  'IsPublished',
  'StatusManager',
  'CommitmentStart',
  'CommitmentFinish',
  'CommitmentType',
  'TimephasedData',
] as const;

/** The same schema, for `PredecessorLink`. */
export const LINK_ORDER = [
  'PredecessorUID',
  'Type',
  'CrossProject',
  'CrossProjectName',
  'LinkLag',
  'LagFormat',
] as const;

export const dateTime = (day: IsoDate, time: '08:00' | '17:00'): string => `${day}T${time}:00`;

export function duration(days: number, minutesPerDay: number): string {
  const minutes = Math.round(days * minutesPerDay);
  return `PT${Math.floor(minutes / 60)}H${minutes % 60}M0S`;
}

/** The one constraint a Project task holds. */
export function constraintOf(bounds: FileConstraints): { type: number; date: IsoDate | null } {
  const {
    startNoEarlierThan: snet,
    startNoLaterThan: snlt,
    finishNoEarlierThan: fnet,
    finishNoLaterThan: fnlt,
  } = bounds;
  const stated = [snet, snlt, fnet, fnlt].filter((day) => day !== null).length;
  if (stated === 0) return { type: 0, date: null };
  if (stated === 2 && snet !== null && snet === snlt) return { type: 2, date: snet };
  if (stated === 2 && fnet !== null && fnet === fnlt) return { type: 3, date: fnet };
  if (stated === 1) {
    const index = [snet, snlt, fnet, fnlt].findIndex((day) => day !== null);
    return { type: 4 + index, date: snet ?? snlt ?? fnet ?? fnlt };
  }
  throw new ScheduleFileError(
    'FILE_CANNOT_HOLD',
    'A Project task holds one constraint; an activity has more.',
  );
}

const WORKING =
  '<WorkingTimes><WorkingTime><FromTime>08:00:00</FromTime>' +
  '<ToTime>16:00:00</ToTime></WorkingTime></WorkingTimes>';

/** A calendar that stands by itself: its week and its dated exceptions. */
export function calendarElement(calendar: FileCalendar, uid: string): string {
  const off = new Set(calendar.weekdaysOff);
  // Day types are numbered from Sunday (1); ISO from Monday.
  const week = [7, 1, 2, 3, 4, 5, 6]
    .map((iso, index) => {
      const working = off.has(iso) ? 0 : 1;
      return (
        `<WeekDay><DayType>${index + 1}</DayType><DayWorking>${working}</DayWorking>` +
        `${working === 1 ? WORKING : ''}</WeekDay>`
      );
    })
    .join('');
  const except = (day: IsoDate, working: 0 | 1): string =>
    `<Exception><TimePeriod><FromDate>${day}T00:00:00</FromDate>` +
    `<ToDate>${day}T23:59:00</ToDate></TimePeriod><DayWorking>${working}</DayWorking>` +
    `${working === 1 ? WORKING : ''}</Exception>`;
  const exceptions = [
    ...calendar.holidays.map((day) => except(day, 0)),
    ...calendar.extraWorkingDays.map((day) => except(day, 1)),
  ].join('');
  return (
    `<Calendar><UID>${uid}</UID><Name>${escape(calendar.name)}</Name>` +
    '<IsBaseCalendar>1</IsBaseCalendar><BaseCalendarUID>-1</BaseCalendarUID>' +
    `<WeekDays>${week}</WeekDays><Exceptions>${exceptions}</Exceptions></Calendar>`
  );
}
