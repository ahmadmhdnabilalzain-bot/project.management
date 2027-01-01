/**
 * CSV as RFC 4180 writes it, UTF-8 with or without a byte-order mark. Cells are only ever text:
 * nothing here or later evaluates them, so a cell that looks like a formula is stored as typed.
 */

export type CsvFault =
  | 'ENCODING'
  | 'QUOTING'
  | 'EMPTY'
  | 'COLUMN_MISSING'
  | 'COLUMN_TWICE'
  | 'TOO_MANY_ROWS'
  | 'ROW_SHAPE';

export class CsvError extends Error {
  constructor(
    readonly code: CsvFault,
    /** The line of the file, when one line is at fault. */
    readonly line?: number,
    readonly column?: string,
  ) {
    super(`The CSV file was refused: ${code}.`);
    this.name = 'CsvError';
  }
}

const MAX_COLUMN_NAME = 64;
const MAX_IGNORED_COLUMNS = 50;

export function parseCsv(text: string): string[][] {
  return records(text).map((record) => record.cells);
}

interface CsvRecord {
  readonly line: number;
  readonly cells: string[];
}

function records(text: string): CsvRecord[] {
  const found: CsvRecord[] = [];
  let cells: string[] = [];
  let line = 1;
  let started = 1;
  let at = 0;

  const endRecord = (): void => {
    // A line with nothing on it is no record.
    if (cells.length > 1 || cells[0] !== '') found.push({ line: started, cells });
    cells = [];
  };

  while (at < text.length) {
    const quoted = text[at] === '"';
    let cell = '';
    if (quoted) {
      for (at += 1; ; at += 1) {
        const next = text[at];
        if (next === undefined) throw new CsvError('QUOTING', started);
        if (next === '"') {
          if (text[at + 1] !== '"') break;
          at += 1;
        }
        if (next === '\n') line += 1;
        cell += next;
      }
      at += 1;
    } else {
      const end = endOfCell(text, at);
      cell = text.slice(at, end);
      if (cell.includes('"')) throw new CsvError('QUOTING', started);
      at = end;
    }
    cells.push(cell);
    const after = text[at];
    if (after === ',') {
      at += 1;
      if (at === text.length) cells.push('');
      continue;
    }
    if (after === '\r' && text[at + 1] === '\n') at += 1;
    else if (after !== undefined && after !== '\n' && after !== '\r') {
      throw new CsvError('QUOTING', started);
    }
    at += 1;
    line += 1;
    endRecord();
    started = line;
  }
  if (cells.length > 0) endRecord();
  return found;
}

function endOfCell(text: string, from: number): number {
  let at = from;
  while (at < text.length && !',\r\n'.includes(text[at] ?? '')) at += 1;
  return at;
}

export interface CsvRow {
  readonly line: number;
  /** By lower-case column name, trimmed. A column the file does not have is absent. */
  readonly cells: Readonly<Record<string, string>>;
}

export interface CsvTable {
  readonly rows: readonly CsvRow[];
  readonly ignoredColumns: readonly string[];
}

export interface CsvShape {
  readonly maxRows: number;
  readonly required: readonly string[];
  readonly known: readonly string[];
}

/** A file with a header row: the known columns by name, and the names of the others. */
export function readTable(file: Uint8Array, shape: CsvShape): CsvTable {
  const [header, ...body] = records(decode(file));
  if (header === undefined || body.length === 0) throw new CsvError('EMPTY');
  if (body.length > shape.maxRows) throw new CsvError('TOO_MANY_ROWS');

  const names = header.cells.map((name) => name.trim().toLowerCase());
  const known = new Set(shape.known);
  const twice = names.find((name, index) => known.has(name) && names.indexOf(name) !== index);
  if (twice !== undefined) throw new CsvError('COLUMN_TWICE', header.line, twice);
  const missing = shape.required.find((name) => !names.includes(name));
  if (missing !== undefined) throw new CsvError('COLUMN_MISSING', header.line, missing);

  const rows = body.map(({ line, cells }) => {
    if (cells.length !== names.length) throw new CsvError('ROW_SHAPE', line);
    const row: Record<string, string> = {};
    names.forEach((name, index) => {
      if (known.has(name)) row[name] = (cells[index] ?? '').trim();
    });
    return { line, cells: row };
  });
  const ignoredColumns = names
    .filter((name) => !known.has(name))
    .slice(0, MAX_IGNORED_COLUMNS)
    .map((name) => name.slice(0, MAX_COLUMN_NAME));
  return { rows, ignoredColumns };
}

function decode(file: Uint8Array): string {
  let text: string;
  try {
    // A byte-order mark is dropped by the decoder.
    text = new TextDecoder('utf-8', { fatal: true }).decode(file);
  } catch (cause) {
    throw Object.assign(new CsvError('ENCODING'), { cause });
  }
  // PostgreSQL stores no NUL in text.
  if (text.includes('\u0000')) throw new CsvError('ENCODING');
  return text;
}
