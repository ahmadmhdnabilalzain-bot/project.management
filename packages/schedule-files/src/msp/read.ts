/** A Project XML export as a {@link FileProgramme}: summary tasks become the WBS. */
import type { IsoDate } from '@pm/progress';
import { decodeXml } from '../decode.js';
import { ScheduleFileError } from '../errors.js';
import { refOf, Report } from '../faults.js';
import { FILE_LIMITS } from '../limits.js';
import type {
  FileActivity,
  FileCalendar,
  FileConstraints,
  FileLink,
  FileProgramme,
  FileWbsNode,
  LinkType,
} from '../model.js';
import { dayOf, daysOfHours, durationDays, numberOf, orNull, textOf } from '../values.js';
import { readCalendars } from './calendar.js';
import { child, childrenOf, readTree, value, type XmlElement } from './tree.js';
import { ELAPSED_FORMATS } from './write-format.js';

/** By `PredecessorLink/Type`. */
const LINKS: readonly LinkType[] = ['FF', 'FS', 'SF', 'SS'];
/** By `ConstraintType`: 0 is as soon as possible, 1 as late as possible. */
const CONSTRAINTS: readonly (readonly (keyof FileConstraints)[] | null)[] = [
  [],
  null,
  ['startNoEarlierThan', 'startNoLaterThan'],
  ['finishNoEarlierThan', 'finishNoLaterThan'],
  ['startNoEarlierThan'],
  ['startNoLaterThan'],
  ['finishNoEarlierThan'],
  ['finishNoLaterThan'],
];
/** `LagFormat` of working time, plain and estimated; percent and elapsed time are not read. */
const LAG_FORMATS = new Set(['', '3', '5', '7', '9', '11', '35', '37', '39', '41', '43', '53']);
const DURATION = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?$/;

interface Context {
  readonly calendars: ReadonlyMap<string, FileCalendar>;
  readonly projectCalendar: string;
  readonly hoursPerDay: number;
  readonly report: Report;
}

export function readMspXml(bytes: Uint8Array): FileProgramme {
  const all = readAll(bytes);
  const used = new Set(all.activities.map((activity) => activity.calendarKey));
  return { ...all, calendars: all.calendars.filter((calendar) => used.has(calendar.key)) };
}

/** As {@link readMspXml}, with the calendars no activity uses: a writer must not add them again. */
export function readAll(bytes: Uint8Array): FileProgramme {
  const { text, warnings } = decodeXml(bytes);
  const project = readTree(text);
  if (project.name !== 'Project') {
    throw new ScheduleFileError('FILE_NOT_RECOGNISED', 'The file is not a Project export.');
  }
  const report = new Report();
  report.warnings.push(...warnings);
  const minutes = numberOf(value(project, 'MinutesPerDay')) ?? 480;
  if (minutes <= 0 || minutes > 1440) report.fail('Project', '', 'MinutesPerDay');
  const hoursPerDay = minutes / 60;
  const calendars = readCalendars(project, hoursPerDay, report);
  const context = {
    calendars,
    projectCalendar: value(project, 'CalendarUID'),
    hoursPerDay,
    report,
  };
  const { wbs, activities, predecessors } = readTasks(project, context);
  const links = readLinks(predecessors, activities, context);
  const dated = (field: string): IsoDate | null =>
    optionalDay(project, field, 'Project', '', report);
  const projectStart = dated('StartDate') ?? report.fail('Project', '', 'StartDate');
  const dataDate = dated('StatusDate');
  report.check();
  return {
    projectStart,
    dataDate: dataDate !== null && dataDate > projectStart ? dataDate : null,
    mustFinishBy: null,
    calendars: [...calendars.values()],
    wbs,
    activities,
    links,
    warnings: report.warnings,
  };
}

function optionalDay(
  element: XmlElement,
  field: string,
  table: string,
  ref: string,
  report: Report,
): IsoDate | null {
  const text = value(element, field);
  // Project writes `NA` where there is no date.
  if (text === '' || text === 'NA') return null;
  const day = dayOf(text);
  if (day === undefined) report.fault(table, ref, field);
  return day ?? null;
}

interface Tasks {
  readonly wbs: FileWbsNode[];
  readonly activities: FileActivity[];
  /** Successor UID to its `PredecessorLink` elements. */
  readonly predecessors: ReadonlyMap<string, readonly XmlElement[]>;
}

function readTasks(project: XmlElement, context: Context): Tasks {
  const wbs: FileWbsNode[] = [];
  const activities: FileActivity[] = [];
  const predecessors = new Map<string, readonly XmlElement[]>();
  /** The summary tasks above the current row, by outline level. */
  const above: { level: number; key: string }[] = [];
  const seen = new Set<string>();
  for (const task of childrenOf(child(project, 'Tasks'), 'Task')) {
    const key = value(task, 'UID');
    const level = Number(value(task, 'OutlineLevel') || '1');
    // UID 0 is the project itself; a blank row has no name and no dates.
    if (key === '0' || value(task, 'IsNull') === '1') continue;
    const row = wbs.length + activities.length + 1;
    if (!/^\d{1,12}$/.test(key)) context.report.fault('Task', String(row), 'UID');
    if (seen.has(key)) context.report.fault('Task', refOf(key, row), 'UID');
    seen.add(key);
    while (above.length > 0 && (above.at(-1)?.level ?? 0) >= level) above.pop();
    const parentKey = above.at(-1)?.key ?? null;
    // Deactivated in Project: it takes no part in the plan. Its links then lead nowhere.
    if (value(task, 'Active') === '0') {
      context.report.warn('ACTIVITY_SKIPPED', refOf(key, row));
      for (const _ of childrenOf(task, 'PredecessorLink')) {
        context.report.warn('LINK_SKIPPED', refOf(key, row));
      }
      continue;
    }
    if (value(task, 'Summary') === '1') {
      // A summary has no bar of its own, so a link onto it cannot be held.
      for (const _ of childrenOf(task, 'PredecessorLink')) {
        context.report.warn('LINK_SKIPPED', refOf(key, row));
      }
      above.push({ level, key });
      wbs.push({
        key,
        parentKey,
        code: textOf(value(task, 'WBS')),
        name: textOf(value(task, 'Name')),
      });
      continue;
    }
    activities.push(readActivity(task, key, parentKey, context));
    predecessors.set(key, childrenOf(task, 'PredecessorLink'));
    if (activities.length > FILE_LIMITS.activities) {
      throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many activities.');
    }
  }
  return { wbs, activities, predecessors };
}

function readActivity(
  task: XmlElement,
  key: string,
  wbsKey: string | null,
  context: Context,
): FileActivity {
  const { calendars, report } = context;
  const own = value(task, 'CalendarUID');
  const calendarKey = own === '' || own === '-1' ? context.projectCalendar : own;
  if (!calendars.has(calendarKey)) report.fault('Task', key, 'CalendarUID');
  const dated = (field: string): IsoDate | null => optionalDay(task, field, 'Task', key, report);

  // Working days cannot say "also on days off": the calendar days are taken, and said.
  const elapsed = ELAPSED_FORMATS.has(value(task, 'DurationFormat'));
  if (elapsed) report.warn('DURATION_ELAPSED', key);
  const days = (field: string): number => {
    const text = value(task, field);
    const parts = DURATION.exec(text === '' ? 'PT0H' : text);
    // A bare "PT" matches the pattern and states no duration at all.
    if (!parts?.slice(1).some(Boolean)) {
      report.fault('Task', key, field);
      return 0;
    }
    const [, d = '0', h = '0', m = '0', s = '0'] = parts;
    const hours = Number(d) * 24 + Number(h) + Number(m) / 60 + Number(s) / 3600;
    const result = durationDays(hours, elapsed ? 24 : context.hoursPerDay);
    if (result.days > FILE_LIMITS.days) report.fault('Task', key, field);
    if (result.rounded) report.warn('DURATION_ROUNDED', key);
    return result.days;
  };
  const actualStart = dated('ActualStart');
  const actualFinish = dated('ActualFinish');
  const milestone = value(task, 'Milestone') === '1' && days('Duration') === 0;
  const linked = child(task, 'PredecessorLink') !== undefined;
  return {
    key,
    wbsKey,
    code: key,
    name: textOf(value(task, 'Name')),
    // A milestone that follows work marks its end; one that follows nothing marks a start.
    kind: milestone ? (linked ? 'finish_milestone' : 'start_milestone') : 'task',
    durationDays: milestone ? 0 : days('Duration'),
    calendarKey,
    ...readConstraint(task, key, dated, report),
    actualStart,
    actualFinish,
    remainingDays:
      milestone || actualStart === null || actualFinish !== null ? null : days('RemainingDuration'),
  };
}

function readConstraint(
  task: XmlElement,
  key: string,
  dated: (field: string) => IsoDate | null,
  report: Report,
): FileConstraints {
  const bounds: Record<keyof FileConstraints, IsoDate | null> = {
    startNoEarlierThan: null,
    startNoLaterThan: null,
    finishNoEarlierThan: null,
    finishNoLaterThan: null,
  };
  const limited = CONSTRAINTS[Number(value(task, 'ConstraintType') || '0')];
  const date = limited?.length === 0 ? null : dated('ConstraintDate');
  if (limited === undefined || limited === null || (limited.length > 0 && date === null)) {
    report.warn('CONSTRAINT_UNSUPPORTED', key);
    return bounds;
  }
  for (const bound of limited) bounds[bound] = date;
  return bounds;
}

function readLinks(
  predecessors: Tasks['predecessors'],
  activities: readonly FileActivity[],
  context: Context,
): FileLink[] {
  const byKey = new Map(activities.map((activity) => [activity.key, activity]));
  const links: FileLink[] = [];
  const seen = new Set<string>();
  for (const [successorKey, elements] of predecessors) {
    for (const element of elements) {
      const predecessor = byKey.get(value(element, 'PredecessorUID'));
      // A link to a summary task or to another file.
      if (predecessor === undefined) {
        context.report.warn('LINK_SKIPPED', successorKey);
        continue;
      }
      const type = LINKS[Number(orNull(value(element, 'Type')) ?? '1')];
      const tenths = numberOf(orNull(value(element, 'LinkLag')) ?? '0');
      if (type === undefined) context.report.fault('PredecessorLink', successorKey, 'Type');
      if (tenths === undefined) context.report.fault('PredecessorLink', successorKey, 'LinkLag');
      if (!LAG_FORMATS.has(value(element, 'LagFormat'))) {
        context.report.fault('PredecessorLink', successorKey, 'LagFormat');
        continue;
      }
      if (type === undefined || tenths === undefined) continue;
      const pair = [predecessor.key, successorKey, type].join('\t');
      if (seen.has(pair)) context.report.fault('PredecessorLink', successorKey, 'Type');
      seen.add(pair);
      const perDay =
        context.calendars.get(predecessor.calendarKey)?.hoursPerDay ?? context.hoursPerDay;
      const lag = daysOfHours(tenths / 600, perDay);
      if (Math.abs(lag.days) > FILE_LIMITS.days) {
        context.report.fault('PredecessorLink', successorKey, 'LinkLag');
      }
      if (lag.rounded) context.report.warn('LAG_ROUNDED', successorKey);
      links.push({ predecessorKey: predecessor.key, successorKey, type, lagDays: lag.days });
      if (links.length > FILE_LIMITS.links) {
        throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many links.');
      }
    }
  }
  return links;
}
