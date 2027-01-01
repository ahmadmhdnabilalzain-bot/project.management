/** The text layout of XER: tab-separated lines that open a table, name its fields and give rows. */
import { ScheduleFileError } from '../errors.js';
import type { Report } from '../faults.js';
import { FILE_LIMITS } from '../limits.js';

export type XerRow = Readonly<Record<string, string>>;
export type XerTables = ReadonlyMap<string, readonly XerRow[]>;

export function readTables(text: string, report: Report): XerTables {
  if (!text.startsWith('ERMHDR\t')) {
    throw new ScheduleFileError('FILE_NOT_RECOGNISED', 'The file is not an XER export.');
  }
  const tables = new Map<string, XerRow[]>();
  let name = '';
  let rows: XerRow[] = [];
  let fields: readonly string[] = [];
  let count = 0;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const [mark, ...values] = line.split('\t');
    if (mark === '%T') {
      name = (values[0] ?? '').trim();
      rows = [];
      fields = [];
      tables.set(name, rows);
    } else if (mark === '%F') {
      if (values.length > FILE_LIMITS.columns) {
        throw new ScheduleFileError('FILE_TOO_LARGE', 'A table has too many fields.');
      }
      fields = values;
    } else if (mark === '%R') {
      count += 1;
      if (count > FILE_LIMITS.rows) {
        throw new ScheduleFileError('FILE_TOO_LARGE', 'The file has too many rows.');
      }
      if (values.length !== fields.length) report.fault(name, String(rows.length + 1), '*');
      else rows.push(rowOf(fields, values));
    }
  }
  return tables;
}

/** A row without a prototype: a field named `__proto__` is only a field. */
function rowOf(fields: readonly string[], values: readonly string[]): XerRow {
  const row = Object.create(null) as Record<string, string>;
  fields.forEach((field, index) => {
    row[field] = values[index] ?? '';
  });
  return row;
}
