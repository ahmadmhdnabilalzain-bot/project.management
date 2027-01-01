/** Compares what the file says with the programme and changes only what differs. */
import { ScheduleFileError } from '../errors.js';
import type { FileActivity, FileCalendar, FileProgramme } from '../model.js';
import { highestId } from '../values.js';
import type { Row, XerDocument } from './document.js';
import { calendarData, constraintPairs, dateText, hoursText, TASK_TYPES } from './write-format.js';
import { writeLinks } from './write-links.js';
import { FIELDS } from './write-empty.js';
import type { CalculatedDates } from './write.js';

export interface Writing {
  readonly document: XerDocument;
  readonly was: FileProgramme;
  readonly now: FileProgramme;
  readonly calculated: ReadonlyMap<string, CalculatedDates>;
  readonly encode: (value: string) => string;
}

/** The file's id of every key of the programme. */
export type Ids = ReadonlyMap<string, string>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const CONSTRAINT_FIELDS = [
  'startNoEarlierThan',
  'startNoLaterThan',
  'finishNoEarlierThan',
  'finishNoLaterThan',
] as const;

/** The rows of a table by their id, plus the ids for keys the file does not have. */
function identify(
  document: XerDocument,
  table: string,
  field: string,
  keys: readonly string[],
): { readonly rows: Map<string, Row>; readonly ids: Ids } {
  const rows = new Map(document.rows(table).map((row) => [document.get(row, field), row]));
  let next = highestId(rows.keys());
  const ids = new Map(keys.map((key) => [key, rows.has(key) ? key : String((next += 1))]));
  return { rows, ids };
}

export const idOf = (ids: Ids, key: string): string => {
  const id = ids.get(key);
  if (id === undefined) {
    throw new ScheduleFileError('FILE_CANNOT_HOLD', 'A reference leads nowhere.');
  }
  return id;
};

export function writeRows(writing: Writing): void {
  writeProject(writing);
  const calendars = writeCalendars(writing);
  const wbs = writeWbs(writing);
  const tasks = writeTasks(writing, calendars, wbs);
  writeLinks(writing, tasks);
}

export const project = ({ document }: Writing): Row => {
  const row = document.rows('PROJECT').find((one) => document.get(one, 'export_flag') !== 'N');
  if (row === undefined) {
    throw new ScheduleFileError('FILE_NO_PROJECT', 'The file has no project.');
  }
  return row;
};

function writeProject(writing: Writing): void {
  const { document, was, now } = writing;
  const row = project(writing);
  const put = (field: string, day: string | null, time: '08:00' | '17:00'): void => {
    document.set(row, field, dateText(day, document.get(row, field), time));
  };
  if (now.projectStart !== was.projectStart) put('plan_start_date', now.projectStart, '08:00');
  if (now.dataDate !== was.dataDate) {
    put('last_recalc_date', now.dataDate ?? now.projectStart, '08:00');
  }
  if (now.mustFinishBy !== was.mustFinishBy) put('plan_end_date', now.mustFinishBy, '17:00');
}

function writeCalendars({ document, was, now, encode }: Writing): Ids {
  const keys = now.calendars.map((calendar) => calendar.key);
  const { rows, ids } = identify(document, 'CALENDAR', 'clndr_id', keys);
  const before = new Map(was.calendars.map((calendar) => [calendar.key, calendar]));
  const week = (calendar: FileCalendar): unknown => [
    calendar.weekdaysOff,
    calendar.holidays,
    calendar.extraWorkingDays,
  ];
  for (const calendar of now.calendars) {
    const row = rows.get(calendar.key);
    const old = before.get(calendar.key);
    if (row === undefined || old === undefined) {
      document.append('CALENDAR', FIELDS.CALENDAR, {
        clndr_id: idOf(ids, calendar.key),
        clndr_name: encode(calendar.name),
        day_hr_cnt: String(calendar.hoursPerDay),
        clndr_data: calendarData(calendar),
      });
      continue;
    }
    if (calendar.name !== old.name) document.set(row, 'clndr_name', encode(calendar.name));
    if (calendar.hoursPerDay !== old.hoursPerDay) {
      document.set(row, 'day_hr_cnt', String(calendar.hoursPerDay));
    }
    if (!same(week(calendar), week(old))) {
      document.set(row, 'clndr_data', calendarData(calendar));
    }
  }
  return ids;
}

/** WBS nodes are only added: the programme does not own the breakdown. */
function writeWbs(writing: Writing): Ids {
  const { document, now, encode } = writing;
  const keys = now.wbs.map((node) => node.key);
  const { rows, ids } = identify(document, 'PROJWBS', 'wbs_id', keys);
  const projectId = document.get(project(writing), 'proj_id');
  for (const node of now.wbs) {
    if (rows.has(node.key)) continue;
    document.append('PROJWBS', FIELDS.PROJWBS, {
      wbs_id: idOf(ids, node.key),
      proj_id: projectId,
      parent_wbs_id: node.parentKey === null ? '' : idOf(ids, node.parentKey),
      proj_node_flag: node.parentKey === null ? 'Y' : 'N',
      wbs_short_name: encode(node.code),
      wbs_name: encode(node.name),
    });
  }
  return ids;
}

function writeTasks(writing: Writing, calendars: Ids, wbs: Ids): Ids {
  const { document, was, now, calculated, encode } = writing;
  const keys = now.activities.map((activity) => activity.key);
  const { rows, ids } = identify(document, 'TASK', 'task_id', keys);
  const before = new Map(was.activities.map((activity) => [activity.key, activity]));
  const hours = hoursOf(now);
  const oldHours = hoursOf(was);
  const projectId = document.get(project(writing), 'proj_id');
  for (const activity of now.activities) {
    let row = rows.get(activity.key);
    const old = before.get(activity.key);
    if (row !== undefined && old === undefined) {
      // The reader left it out (a summary or level of effort): it is not ours to change.
      throw new ScheduleFileError('FILE_CANNOT_HOLD', 'An activity takes an id of the file.');
    }
    row ??= document.append('TASK', FIELDS.TASK, {
      task_id: idOf(ids, activity.key),
      proj_id: projectId,
    });
    writeTask(writing, row, activity, old, {
      perDay: hours.get(activity.calendarKey) ?? 0,
      perDayWas: old === undefined ? undefined : oldHours.get(old.calendarKey),
      calendarId: idOf(calendars, activity.calendarKey),
      wbsId: activity.wbsKey === null ? '' : idOf(wbs, activity.wbsKey),
      encode,
    });
    const dates = calculated.get(activity.key);
    if (dates !== undefined) writeDates(document, row, dates, hours.get(activity.calendarKey));
  }
  removeTasks(
    document,
    was.activities.map((activity) => activity.key).filter((key) => !ids.has(key)),
  );
  return ids;
}

export const hoursOf = (programme: FileProgramme): Map<string, number> =>
  new Map(programme.calendars.map((calendar) => [calendar.key, calendar.hoursPerDay]));

interface TaskPlace {
  readonly perDay: number;
  readonly perDayWas: number | undefined;
  readonly calendarId: string;
  readonly wbsId: string;
  readonly encode: (value: string) => string;
}

function writeTask(
  { document }: Writing,
  row: Row,
  activity: FileActivity,
  old: FileActivity | undefined,
  place: TaskPlace,
): void {
  const changed = (...fields: readonly (keyof FileActivity)[]): boolean =>
    old === undefined || fields.some((field) => activity[field] !== old[field]);
  // A day of another length changes the hours that the same days are.
  const resized = place.perDay !== place.perDayWas;
  const put = (field: string, value: string): void => {
    document.set(row, field, value);
  };
  const date = (field: string, day: string | null, time: '08:00' | '17:00'): void => {
    put(field, dateText(day, document.get(row, field), time));
  };
  if (changed('code')) put('task_code', place.encode(activity.code));
  if (changed('name')) put('task_name', place.encode(activity.name));
  if (changed('kind')) put('task_type', TASK_TYPES[activity.kind]);
  if (changed('calendarKey')) put('clndr_id', place.calendarId);
  if (changed('wbsKey')) put('wbs_id', place.wbsId);
  if (changed('durationDays') || resized) {
    put('target_drtn_hr_cnt', hoursText(activity.durationDays, place.perDay));
  }
  if (changed('remainingDays', 'actualStart', 'actualFinish') || resized) {
    const open = activity.actualFinish === null ? activity.durationDays : 0;
    const text = hoursText(activity.remainingDays ?? open, place.perDay);
    // Without a remaining duration of its own it follows from the rest.
    if (activity.remainingDays === null) document.setIfHeld(row, 'remain_drtn_hr_cnt', text);
    else put('remain_drtn_hr_cnt', text);
  }
  if (changed('actualStart')) date('act_start_date', activity.actualStart, '08:00');
  if (changed('actualFinish')) date('act_end_date', activity.actualFinish, '17:00');
  if (changed('actualStart', 'actualFinish'))
    document.setIfHeld(row, 'status_code', statusOf(activity));
  if (changed(...CONSTRAINT_FIELDS)) writeConstraints(document, row, activity);
}

const statusOf = (activity: FileActivity): string => {
  if (activity.actualFinish !== null) return 'TK_Complete';
  return activity.actualStart === null ? 'TK_NotStart' : 'TK_Active';
};

function writeConstraints(document: XerDocument, row: Row, activity: FileActivity): void {
  const found = constraintPairs(activity);
  ['', '2'].forEach((suffix, index) => {
    const pair = found[index];
    const dateField = `cstr_date${suffix}`;
    document.set(row, `cstr_type${suffix}`, pair?.type ?? '');
    document.set(
      row,
      dateField,
      dateText(pair?.date ?? null, document.get(row, dateField), '08:00'),
    );
  });
}

function writeDates(document: XerDocument, row: Row, dates: CalculatedDates, perDay = 0): void {
  const put = (field: string, day: string | null, time: '08:00' | '17:00'): void => {
    document.setIfHeld(row, field, dateText(day, document.get(row, field), time));
  };
  put('early_start_date', dates.earlyStart, '08:00');
  put('early_end_date', dates.earlyFinish, '17:00');
  put('late_start_date', dates.lateStart, '08:00');
  put('late_end_date', dates.lateFinish, '17:00');
  const float = dates.totalFloatDays;
  document.setIfHeld(row, 'total_float_hr_cnt', float === null ? '' : hoursText(float, perDay));
}

/** Removes the activities and every row of another table that points at one of them. */
function removeTasks(document: XerDocument, keys: readonly string[]): void {
  if (keys.length === 0) return;
  const gone = new Set(keys);
  const userFields = new Set(
    document
      .rows('UDFTYPE')
      .filter((row) => document.get(row, 'table_name') === 'TASK')
      .map((row) => document.get(row, 'udf_type_id')),
  );
  for (const table of document.names()) {
    for (const row of document.rows(table)) {
      const points =
        gone.has(document.get(row, 'task_id')) ||
        gone.has(document.get(row, 'pred_task_id')) ||
        (userFields.has(document.get(row, 'udf_type_id')) &&
          gone.has(document.get(row, 'fk_id')) &&
          table === 'UDFVALUE');
      if (points) row.removed = true;
    }
  }
}
