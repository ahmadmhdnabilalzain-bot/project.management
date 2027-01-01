/** An XER export as a {@link FileProgramme}. One project per file. */
import type { IsoDate } from '@pm/progress';
import { decodeFile } from '../decode.js';
import { ScheduleFileError } from '../errors.js';
import { Report } from '../faults.js';
import { FILE_LIMITS } from '../limits.js';
import type {
  ActivityKind,
  FileActivity,
  FileCalendar,
  FileConstraints,
  FileLink,
  FileProgramme,
  FileWbsNode,
  LinkType,
} from '../model.js';
import { dayOf, daysOfHours, numberOf, orNull, textOf } from '../values.js';
import { readPattern } from './calendar.js';
import { readTables, type XerRow, type XerTables } from './tables.js';

const KINDS: Readonly<Record<string, ActivityKind>> = {
  TT_Task: 'task',
  TT_Rsrc: 'task',
  TT_Mile: 'start_milestone',
  TT_FinMile: 'finish_milestone',
};
const SKIPPED = new Set(['TT_LOE', 'TT_WBS']);
const LINKS: Readonly<Record<string, LinkType>> = {
  PR_FS: 'FS',
  PR_SS: 'SS',
  PR_FF: 'FF',
  PR_SF: 'SF',
};

type Bound = keyof FileConstraints;
/** What each constraint type limits; the mandatory ones are kept as limits and said so. */
const CONSTRAINTS: Readonly<Record<string, readonly Bound[]>> = {
  CS_MSOA: ['startNoEarlierThan'],
  CS_MSOB: ['startNoLaterThan'],
  CS_MEOA: ['finishNoEarlierThan'],
  CS_MEOB: ['finishNoLaterThan'],
  CS_MSO: ['startNoEarlierThan', 'startNoLaterThan'],
  CS_MEO: ['finishNoEarlierThan', 'finishNoLaterThan'],
  CS_MANDSTART: ['startNoEarlierThan', 'startNoLaterThan'],
  CS_MANDFIN: ['finishNoEarlierThan', 'finishNoLaterThan'],
};

const DEFAULT_HOURS = 8;

export function readXer(bytes: Uint8Array): FileProgramme {
  const { text, warnings } = decodeFile(bytes);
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
  const activities = tasks.flatMap((row) => readActivity(row, calendars, report));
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
    calendars: usedCalendars(calendars, activities),
    wbs: readWbs(ofProject('PROJWBS')),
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
  return new Map(
    rows.map((row) => {
      const key = row['clndr_id'] ?? '';
      const hours = numberOf(row['day_hr_cnt'] ?? '') ?? DEFAULT_HOURS;
      const data = row['clndr_data'] ?? '';
      if (data === '') report.warn('CALENDAR_DEFAULTED', key);
      const pattern =
        data === ''
          ? { weekdaysOff: [6, 7], holidays: [], extraWorkingDays: [] }
          : readPattern(data);
      if (hours <= 0 || hours > 24) report.fault('CALENDAR', key, 'day_hr_cnt');
      if (pattern.weekdaysOff.length > 6) report.fault('CALENDAR', key, 'clndr_data');
      return [key, { key, name: textOf(row['clndr_name'] ?? ''), hoursPerDay: hours, ...pattern }];
    }),
  );
}

const usedCalendars = (
  calendars: ReadonlyMap<string, FileCalendar>,
  activities: readonly FileActivity[],
): FileCalendar[] => {
  const used = new Set(activities.map((activity) => activity.calendarKey));
  return [...calendars.values()].filter((calendar) => used.has(calendar.key));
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
  calendars: ReadonlyMap<string, FileCalendar>,
  report: Report,
): FileActivity[] {
  const key = row['task_id'] ?? '';
  const type = row['task_type'] ?? '';
  if (SKIPPED.has(type)) {
    report.warn('ACTIVITY_SKIPPED', textOf(row['task_code'] ?? key));
    return [];
  }
  const kind = KINDS[type];
  const calendar = calendars.get(row['clndr_id'] ?? '');
  const code = textOf(row['task_code'] ?? '');
  if (kind === undefined) report.fault('TASK', key, 'task_type');
  if (calendar === undefined) report.fault('TASK', key, 'clndr_id');
  if (key === '') report.fault('TASK', key, 'task_id');
  if (code === '') report.fault('TASK', key, 'task_code');
  if (kind === undefined || calendar === undefined) return [];

  const days = (field: string): number => {
    const hours = numberOf(orNull(row[field]) ?? '0');
    if (hours === undefined || hours < 0) {
      report.fault('TASK', key, field);
      return 0;
    }
    const result = daysOfHours(hours, calendar.hoursPerDay);
    if (result.rounded) report.warn('DURATION_ROUNDED', code);
    return result.days;
  };
  const dated = (field: string): IsoDate | null => optionalDay(row, field, 'TASK', key, report);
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

function readConstraints(
  row: XerRow,
  code: string,
  dated: (field: string) => IsoDate | null,
  report: Report,
): FileConstraints {
  const bounds: Record<Bound, IsoDate | null> = {
    startNoEarlierThan: null,
    startNoLaterThan: null,
    finishNoEarlierThan: null,
    finishNoLaterThan: null,
  };
  for (const [typeField, dateField] of [
    ['cstr_type', 'cstr_date'],
    ['cstr_type2', 'cstr_date2'],
  ] as const) {
    const type = row[typeField] ?? '';
    if (type === '') continue;
    const limited = CONSTRAINTS[type];
    const date = dated(dateField);
    if (limited === undefined || date === null) {
      report.warn('CONSTRAINT_UNSUPPORTED', code);
      continue;
    }
    if (type.startsWith('CS_MAND')) report.warn('CONSTRAINT_SOFTENED', code);
    for (const bound of limited) bounds[bound] = date;
  }
  return bounds;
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
  return rows.flatMap((row) => {
    const key = row['task_pred_id'] ?? '';
    const predecessor = byKey.get(row['pred_task_id'] ?? '');
    const successor = byKey.get(row['task_id'] ?? '');
    // A link to another project of the database, or to an activity left out.
    if (predecessor === undefined || successor === undefined) {
      report.warn('LINK_SKIPPED', key);
      return [];
    }
    const type = LINKS[row['pred_type'] ?? ''];
    const hours = numberOf(orNull(row['lag_hr_cnt']) ?? '0');
    if (type === undefined) report.fault('TASKPRED', key, 'pred_type');
    if (hours === undefined) report.fault('TASKPRED', key, 'lag_hr_cnt');
    if (type === undefined || hours === undefined) return [];
    const perDay = calendars.get(predecessor.calendarKey)?.hoursPerDay ?? DEFAULT_HOURS;
    const lag = daysOfHours(hours, perDay);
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
