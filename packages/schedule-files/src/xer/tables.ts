/** The text layout of XER: tab-separated lines that open a table, name its fields and give rows. */
import { ScheduleFileError } from '../errors.js';
import type { Report } from '../faults.js';
import { FILE_LIMITS } from '../limits.js';

export type XerRow = Readonly<Record<string, string>>;
export type XerTables = ReadonlyMap<string, readonly XerRow[]>;

/**
 * The tables and fields the reader reads. Nothing else is kept: a wide table of the largest file
 * would otherwise cost several times its size in memory.
 */
const READ = new Map(
  Object.entries({
    PROJECT: 'proj_id export_flag plan_start_date last_recalc_date plan_end_date',
    CALENDAR: 'clndr_id clndr_name day_hr_cnt clndr_data',
    PROJWBS: 'wbs_id proj_id parent_wbs_id wbs_short_name wbs_name',
    TASK:
      'task_id proj_id wbs_id clndr_id task_code task_name task_type target_drtn_hr_cnt ' +
      'remain_drtn_hr_cnt act_start_date act_end_date cstr_type cstr_date cstr_type2 cstr_date2',
    TASKPRED: 'task_pred_id task_id pred_task_id pred_type lag_hr_cnt',
  }).map(([table, fields]) => [table, new Set(fields.split(' '))]),
);

/** Counted before the text is split, so that a file of empty lines costs nothing. */
export function assertLines(text: string): void {
  // Each break once: in "a\r\nb\rc" it matches "\r\n" and "\r", and nothing of the letters.
  const breaks = /\r\n|\n|\r/g;
  let count = 0;
  while (breaks.exec(text) !== null) {
    count += 1;
    if (count > FILE_LIMITS.lines) {
      throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many lines.');
    }
  }
}

/** Counted before a line is split, so that a line of tabs costs nothing. */
function assertWidth(line: string): void {
  let tabs = 0;
  for (let at = line.indexOf('\t'); at !== -1; at = line.indexOf('\t', at + 1)) {
    tabs += 1;
    if (tabs > FILE_LIMITS.columns) {
      throw new ScheduleFileError('FILE_TOO_LARGE', 'A table has too many fields.');
    }
  }
}

export function readTables(text: string, report: Report): XerTables {
  if (!text.startsWith('ERMHDR\t')) {
    throw new ScheduleFileError('FILE_NOT_RECOGNISED', 'The file is not an XER export.');
  }
  assertLines(text);
  const tables = new Map<string, XerRow[]>();
  let name = '';
  let rows: XerRow[] | undefined;
  let wanted: ReadonlySet<string> | undefined;
  let fields: readonly string[] = [];
  let count = 0;
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (line.startsWith('%T\t')) {
      name = line.slice('%T\t'.length).trim();
      wanted = READ.get(name);
      rows = wanted === undefined ? undefined : [];
      fields = [];
      if (rows !== undefined) tables.set(name, rows);
    } else if (line.startsWith('%F\t')) {
      assertWidth(line);
      if (rows !== undefined) fields = line.split('\t').slice(1);
    } else if (line.startsWith('%R\t')) {
      count += 1;
      if (count > FILE_LIMITS.rows) {
        throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many rows.');
      }
      assertWidth(line);
      if (rows === undefined) continue;
      const values = line.split('\t').slice(1);
      if (values.length !== fields.length) report.fault(name, String(rows.length + 1), '*');
      else rows.push(rowOf(fields, values, wanted));
    }
  }
  return tables;
}

/** A row without a prototype: a field named `__proto__` is only a field. */
function rowOf(
  fields: readonly string[],
  values: readonly string[],
  wanted: ReadonlySet<string> | undefined,
): XerRow {
  const row = Object.create(null) as Record<string, string>;
  fields.forEach((field, index) => {
    if (wanted?.has(field) === true) row[field] = values[index] ?? '';
  });
  return row;
}
