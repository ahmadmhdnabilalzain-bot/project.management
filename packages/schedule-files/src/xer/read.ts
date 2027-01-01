/** An XER export as a {@link FileProgramme}. One project per file. */
import type { IsoDate } from '@pm/progress';
import { type CodePage, decodeXer } from '../decode.js';
import { ScheduleFileError } from '../errors.js';
import { refOf, Report } from '../faults.js';
import { FILE_LIMITS } from '../limits.js';
import type {
  ActivityKind,
  FileActivity,
  FileCalendar,
  FileLink,
  FileProgramme,
  FileWbsNode,
  LinkType,
} from '../model.js';
import { dayOf, daysOfHours, durationDays, numberOf, orNull, textOf } from '../values.js';
import { readPattern } from './calendar.js';
import { readConstraints } from './constraints.js';
import { readTables, type XerRow, type XerTables } from './tables.js';

const KINDS = new Map<string, ActivityKind>([
  ['TT_Task', 'task'],
  ['TT_Rsrc', 'task'],
  ['TT_Mile', 'start_milestone'],
  ['TT_FinMile', 'finish_milestone'],
]);
const SKIPPED = new Set(['TT_LOE', 'TT_WBS']);
const LINKS = new Map<string, LinkType>([
  ['PR_FS', 'FS'],
  ['PR_SS', 'SS'],
  ['PR_FF', 'FF'],
  ['PR_SF', 'SF'],
]);

const DEFAULT_HOURS = 8;

export interface XerReading {
  /** When the caller knows it; otherwise it is told from the bytes, or the file is refused. */
  readonly codePage?: CodePage | undefined;
}

export function readXer(bytes: Uint8Array, reading: XerReading = {}): FileProgramme {
  const all = readAll(bytes, reading);
  return { ...all, calendars: usedCalendars(all.calendars, all.activities) };
}

/** As {@link readXer}, with the calendars no activity uses: a writer must not add them again. */
export function readAll(bytes: Uint8Array, reading: XerReading = {}): FileProgramme {
  const { text, warnings } = decodeXer(bytes, reading.codePage);
  const report = new Report();
  report.warnings.push(...warnings);
  const tables = readTables(text, report);
  const project = onlyProject(tables);
  const ofProject = (table: string): readonly XerRow[] =>
    (tables.get(table) ?? []).filter((row) => row['proj_id'] === project['proj_id']);

  const calendars = readCalendars(tables.get('CALENDAR') ?? [], report);
  const tasks = ofProject('TASK');
  if (tasks.length > FILE_LIMITS.activities) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many activities.');
  }
  report.unique(
    tasks,
    (row) => row['task_id'] ?? '',
    (row, n) => ['TASK', refOf(row['task_id'] ?? '', n), 'task_id'],
  );
  const wbsRows = ofProject('PROJWBS');
  report.unique(
    wbsRows,
    (row) => row['wbs_id'] ?? '',
    (row, n) => ['PROJWBS', refOf(row['wbs_id'] ?? '', n), 'wbs_id'],
  );
  const activities = tasks.flatMap((row, index) =>
    readActivity(row, refOf(row['task_id'] ?? '', index + 1), calendars, report),
  );
  const links = readLinks(tables.get('TASKPRED') ?? [], activities, calendars, report);
  const dated = (field: string): IsoDate | null =>
    optionalDay(project, field, 'PROJECT', project['proj_id'] ?? '', report);
  const projectStart =
    dated('plan_start_date') ?? report.fail('PROJECT', project['proj_id'] ?? '', 'plan_start_date');
  const dataDate = dated('last_recalc_date');
  const mustFinishBy = dated('plan_end_date');
  report.check();
  return {
    projectStart,
    // A data date on or before the start says nothing has happened yet.
    dataDate: dataDate !== null && dataDate > projectStart ? dataDate : null,
    mustFinishBy,
    calendars: [...calendars.values()],
    wbs: readWbs(wbsRows),
    activities,
    links,
    warnings: report.warnings,
  };
}

function onlyProject(tables: XerTables): XerRow {
  const projects = (tables.get('PROJECT') ?? []).filter((row) => row['export_flag'] !== 'N');
  const [first] = projects;
  if (first === undefined) {
    throw new ScheduleFileError('FILE_NO_PROJECT', 'The file has no project.');
  }
  if (projects.length > 1) {
    throw new ScheduleFileError('FILE_SEVERAL_PROJECTS', 'The file has more than one project.');
  }
  return first;
}

function optionalDay(
  row: XerRow,
  field: string,
  table: string,
  ref: string,
  report: Report,
): IsoDate | null {
  const value = row[field] ?? '';
  if (value === '') return null;
  const day = dayOf(value);
  if (day === undefined) report.fault(table, ref, field);
  return day ?? null;
}

function readCalendars(rows: readonly XerRow[], report: Report): Map<string, FileCalendar> {
  if (rows.length > FILE_LIMITS.calendars) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many calendars.');
  }
  report.unique(
    rows,
    (row) => row['clndr_id'] ?? '',
    (row, n) => ['CALENDAR', refOf(row['clndr_id'] ?? '', n), 'clndr_id'],
  );
  return new Map(
    rows.map((row, index) => {
      const key = row['clndr_id'] ?? '';
      const ref = refOf(key, index + 1);
      const hours = numberOf(row['day_hr_cnt'] ?? '') ?? DEFAULT_HOURS;
      const data = row['clndr_data'] ?? '';
      if (data === '') report.warn('CALENDAR_DEFAULTED', ref);
      const pattern =
        data === ''
          ? { weekdaysOff: [6, 7], holidays: [], extraWorkingDays: [] }
          : readPattern(data);
      if (hours <= 0 || hours > 24) report.fault('CALENDAR', ref, 'day_hr_cnt');
      if (pattern.weekdaysOff.length > 6) report.fault('CALENDAR', ref, 'clndr_data');
      return [key, { key, name: textOf(row['clndr_name'] ?? ''), hoursPerDay: hours, ...pattern }];
    }),
  );
}

const usedCalendars = (
  calendars: readonly FileCalendar[],
  activities: readonly FileActivity[],
): FileCalendar[] => {
  const used = new Set(activities.map((activity) => activity.calendarKey));
  return calendars.filter((calendar) => used.has(calendar.key));
};

function readWbs(rows: readonly XerRow[]): FileWbsNode[] {
  const keys = new Set(rows.map((row) => row['wbs_id']));
  return rows.map((row) => {
    const parent = row['parent_wbs_id'] ?? '';
    return {
      key: row['wbs_id'] ?? '',
      parentKey: keys.has(parent) ? parent : null,
      code: textOf(row['wbs_short_name'] ?? ''),
      name: textOf(row['wbs_name'] ?? ''),
    };
  });
}

function readActivity(
  row: XerRow,
  ref: string,
  calendars: ReadonlyMap<string, FileCalendar>,
  report: Report,
): FileActivity[] {
  const key = row['task_id'] ?? '';
  const type = row['task_type'] ?? '';
  if (SKIPPED.has(type)) {
    report.warn('ACTIVITY_SKIPPED', textOf(row['task_code'] ?? ref));
    return [];
  }
  const kind = KINDS.get(type);
  const calendar = calendars.get(row['clndr_id'] ?? '');
  const code = textOf(row['task_code'] ?? '');
  if (kind === undefined) report.fault('TASK', ref, 'task_type');
  if (calendar === undefined) report.fault('TASK', ref, 'clndr_id');
  if (key === '') report.fault('TASK', ref, 'task_id');
  if (code === '') report.fault('TASK', ref, 'task_code');
  if (kind === undefined || calendar === undefined) return [];

  const days = (field: string): number => {
    const hours = numberOf(orNull(row[field]) ?? '0');
    if (hours === undefined || hours < 0) {
      report.fault('TASK', ref, field);
      return 0;
    }
    const result = durationDays(hours, calendar.hoursPerDay);
    if (result.days > FILE_LIMITS.days) report.fault('TASK', ref, field);
    if (result.rounded) report.warn('DURATION_ROUNDED', code);
    return result.days;
  };
  const dated = (field: string): IsoDate | null => optionalDay(row, field, 'TASK', ref, report);
  const milestone = kind !== 'task';
  const actualStart = dated('act_start_date');
  const actualFinish = dated('act_end_date');
  return [
    {
      key,
      wbsKey: orNull(row['wbs_id']),
      code,
      name: textOf(row['task_name'] ?? ''),
      kind,
      durationDays: milestone ? 0 : days('target_drtn_hr_cnt'),
      calendarKey: calendar.key,
      ...readConstraints(row, code, dated, report),
      actualStart,
      actualFinish,
      remainingDays:
        milestone || actualStart === null || actualFinish !== null
          ? null
          : days('remain_drtn_hr_cnt'),
    },
  ];
}

function readLinks(
  rows: readonly XerRow[],
  activities: readonly FileActivity[],
  calendars: ReadonlyMap<string, FileCalendar>,
  report: Report,
): FileLink[] {
  if (rows.length > FILE_LIMITS.links) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many links.');
  }
  const byKey = new Map(activities.map((activity) => [activity.key, activity]));
  report.unique(
    rows,
    (row) => [row['pred_task_id'], row['task_id'], row['pred_type']].join('\t'),
    (row, n) => ['TASKPRED', refOf(row['task_pred_id'] ?? '', n), 'pred_task_id'],
  );
  return rows.flatMap((row, index) => {
    const key = refOf(row['task_pred_id'] ?? '', index + 1);
    const predecessor = byKey.get(row['pred_task_id'] ?? '');
    const successor = byKey.get(row['task_id'] ?? '');
    // A link to another project of the database, or to an activity left out.
    if (predecessor === undefined || successor === undefined) {
      report.warn('LINK_SKIPPED', key);
      return [];
    }
    const type = LINKS.get(row['pred_type'] ?? '');
    const hours = numberOf(orNull(row['lag_hr_cnt']) ?? '0');
    if (type === undefined) report.fault('TASKPRED', key, 'pred_type');
    if (hours === undefined) report.fault('TASKPRED', key, 'lag_hr_cnt');
    if (type === undefined || hours === undefined) return [];
    const perDay = calendars.get(predecessor.calendarKey)?.hoursPerDay ?? DEFAULT_HOURS;
    const lag = daysOfHours(hours, perDay);
    if (Math.abs(lag.days) > FILE_LIMITS.days) report.fault('TASKPRED', key, 'lag_hr_cnt');
    if (lag.rounded) report.warn('LAG_ROUNDED', successor.code);
    return [
      {
        predecessorKey: predecessor.key,
        successorKey: successor.key,
        type,
        lagDays: lag.days,
      },
    ];
  });
}
