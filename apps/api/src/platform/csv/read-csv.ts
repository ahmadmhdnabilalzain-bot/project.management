/**
 * A strict RFC 4180 reader: comma-separated, quotes doubled inside quotes, CRLF or LF. It says
 * which line each record starts on, so that a fault can be shown where the person will look.
 */
export interface CsvRecord {
  /** The line of the file the record starts on, from 1. */
  readonly line: number;
  readonly fields: readonly string[];
}

export class CsvFault extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(message);
    this.name = 'CsvFault';
  }
}

export function readCsv(text: string): CsvRecord[] {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let line = 1;
  let startedOn = 1;
  let quoted = false;
  let closed = false;

  const endField = (): void => {
    fields.push(field);
    field = '';
    closed = false;
  };
  const endRecord = (): void => {
    endField();
    // A line with nothing on it is not a record.
    if (fields.length > 1 || fields[0] !== '') records.push({ line: startedOn, fields });
    fields = [];
  };

  for (let at = 0; at < source.length; at += 1) {
    const char = source[at] ?? '';
    if (quoted) {
      if (char === '"' && source[at + 1] === '"') {
        field += '"';
        at += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        if (char === '\n') line += 1;
        field += char;
      }
    } else if (char === ',') {
      endField();
    } else if (char === '\n' || (char === '\r' && source[at + 1] === '\n')) {
      if (char === '\r') at += 1;
      endRecord();
      line += 1;
      startedOn = line;
    } else if (closed) {
      throw new CsvFault(line, 'Text follows a closing quote.');
    } else if (char === '"') {
      if (field !== '') throw new CsvFault(line, 'A quote starts in the middle of a value.');
      quoted = true;
    } else {
      field += char;
    }
  }
  if (quoted) throw new CsvFault(startedOn, 'A quoted value is never closed.');
  if (field !== '' || fields.length > 0 || closed) endRecord();
  return records;
}
