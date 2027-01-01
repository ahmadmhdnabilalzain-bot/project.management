/**
 * The file a terminal exports, read with the column mapping of its device (design
 * `docs/design/06-site-attendance.md` section 5.4). Pure: it reads no table and stores nothing.
 * Every row is checked before any is used, so a file is taken whole or not at all.
 */
import { civilDate } from '../../platform/calendar/civil-date.js';
import { CsvFault, readCsv, type CsvRecord } from '../../platform/csv/read-csv.js';
import {
  EARLIEST_ATTENDANCE_YEAR,
  WORKER_REF_REGEX,
} from '../../platform/database/schema/attendance-devices.js';

export const MAX_IMPORT_ROWS = 5_000;
/** The same shape a device may send: never a name, which would need a space. */
const PERSON_ID = new RegExp(WORKER_REF_REGEX);

export interface ColumnMapping {
  /** The header of each column in the file, as the terminal writes it. */
  readonly columns: {
    readonly person: string;
    readonly record: string;
    readonly time: string;
    readonly direction: string;
    readonly confidence?: string | undefined;
  };
  /** The order of the date; the clock follows as `HH:mm` or `HH:mm:ss`. */
  readonly timeFormat: 'year-month-day' | 'day-month-year' | 'month-day-year';
  readonly timeZone: 'Asia/Dubai' | 'UTC';
  /** What the terminal writes for each direction; read without regard to letter case. */
  readonly directionValues: { readonly in: string; readonly out: string };
}

export interface DeviceFileRow {
  readonly line: number;
  /** The terminal's own id for the person, not yet a worker. */
  readonly externalPersonId: string;
  /** The terminal's record number: the sequence that stops a record being counted twice. */
  readonly recordNumber: number;
  readonly deviceTime: Date;
  readonly direction: 'in' | 'out';
  readonly confidence: number | null;
}

export type DeviceFileFault =
  | 'QUOTING'
  | 'EMPTY'
  | 'COLUMN_MISSING'
  | 'COLUMN_TWICE'
  | 'TOO_MANY_ROWS'
  | 'ROW_SHAPE'
  | 'PERSON'
  | 'RECORD_NUMBER'
  | 'RECORD_NUMBER_TWICE'
  | 'TIME'
  | 'DIRECTION'
  | 'CONFIDENCE';

export class DeviceFileError extends Error {
  constructor(
    readonly code: DeviceFileFault,
    /** The line of the file, when one line is at fault. */
    readonly line?: number,
  ) {
    super(`The device file was refused: ${code}.`);
    this.name = 'DeviceFileError';
  }
}

const DATE_ORDERS = {
  'year-month-day': /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})/,
  'day-month-year': /^(?<d>\d{2})\/(?<m>\d{2})\/(?<y>\d{4})/,
  'month-day-year': /^(?<m>\d{2})\/(?<d>\d{2})\/(?<y>\d{4})/,
} as const;
const CLOCK = /^[ T](?<h>[01]\d|2[0-3]):(?<min>[0-5]\d)(?::(?<s>[0-5]\d))?$/;
const OFFSETS = { 'Asia/Dubai': '+04:00', UTC: 'Z' } as const;

function instantOf(text: string, mapping: ColumnMapping): Date | null {
  const date = DATE_ORDERS[mapping.timeFormat].exec(text);
  if (!date?.groups) return null;
  const clock = CLOCK.exec(text.slice(date[0].length));
  if (!clock?.groups) return null;
  const { y = '', m = '', d = '' } = date.groups;
  const { h = '', min = '', s = '00' } = clock.groups;
  if (Number(y) < EARLIEST_ATTENDANCE_YEAR) return null;
  try {
    const day = civilDate(`${y}-${m}-${d}`);
    return new Date(`${day}T${h}:${min}:${s}${OFFSETS[mapping.timeZone]}`);
  } catch {
    // Not a calendar day, such as 30 February.
    return null;
  }
}

function recordsOf(text: string): CsvRecord[] {
  try {
    return readCsv(text);
  } catch (error) {
    if (error instanceof CsvFault) throw new DeviceFileError('QUOTING', error.line);
    throw error;
  }
}

/** Where each column of the mapping stands in the file. */
function columnsOf(header: CsvRecord, mapping: ColumnMapping) {
  const names = header.fields.map((name) => name.trim());
  const at = (name: string): number => {
    const found = names.indexOf(name);
    if (found === -1) throw new DeviceFileError('COLUMN_MISSING', header.line);
    if (names.includes(name, found + 1)) throw new DeviceFileError('COLUMN_TWICE', header.line);
    return found;
  };
  const { person, record, time, direction, confidence } = mapping.columns;
  return {
    person: at(person),
    record: at(record),
    time: at(time),
    direction: at(direction),
    confidence: confidence === undefined ? null : at(confidence),
    count: names.length,
  };
}

function rowOf(
  { line, fields }: CsvRecord,
  columns: ReturnType<typeof columnsOf>,
  mapping: ColumnMapping,
): DeviceFileRow {
  const fault = (code: DeviceFileFault) => new DeviceFileError(code, line);
  if (fields.length !== columns.count) throw fault('ROW_SHAPE');
  const cell = (at: number): string => (fields[at] ?? '').trim();

  const externalPersonId = cell(columns.person);
  if (!PERSON_ID.test(externalPersonId)) throw fault('PERSON');

  const recordNumber = Number(cell(columns.record));
  if (
    !/^\d+$/.test(cell(columns.record)) ||
    !Number.isSafeInteger(recordNumber) ||
    recordNumber < 1
  ) {
    throw fault('RECORD_NUMBER');
  }

  const deviceTime = instantOf(cell(columns.time), mapping);
  if (!deviceTime) throw fault('TIME');

  const written = cell(columns.direction).toLowerCase();
  const direction = (['in', 'out'] as const).find(
    (one) => mapping.directionValues[one].toLowerCase() === written,
  );
  if (!direction) throw fault('DIRECTION');

  let confidence: number | null = null;
  if (columns.confidence !== null && cell(columns.confidence) !== '') {
    confidence = Number(cell(columns.confidence));
    if (!(confidence >= 0 && confidence <= 1)) throw fault('CONFIDENCE');
  }
  return { line, externalPersonId, recordNumber, deviceTime, direction, confidence };
}

export function readDeviceFile(text: string, mapping: ColumnMapping): DeviceFileRow[] {
  const [header, ...records] = recordsOf(text);
  if (!header || records.length === 0) throw new DeviceFileError('EMPTY');
  if (records.length > MAX_IMPORT_ROWS) throw new DeviceFileError('TOO_MANY_ROWS');
  const columns = columnsOf(header, mapping);
  const seen = new Set<number>();
  return records.map((record) => {
    const row = rowOf(record, columns, mapping);
    if (seen.has(row.recordNumber)) {
      throw new DeviceFileError('RECORD_NUMBER_TWICE', record.line);
    }
    seen.add(row.recordNumber);
    return row;
  });
}
