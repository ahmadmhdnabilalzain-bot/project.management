/**
 * A strict RFC 4180 reader: comma-separated (or semicolon, as Excel writes it in some regions), quotes doubled inside quotes, CRLF or LF. It says
 * which line each record starts on, so that a fault can be shown where the person will look.
 */
export interface CsvRecord {
  /** The line of the file the record starts on, from 1. */
  readonly line: number;
  readonly fields: readonly string[];
  /** Columns that held a number, a date or true/false in a workbook: not the text as typed. */
  readonly numeric?: ReadonlySet<number>;
  /** Of those, the whole numbers the sheet shows digit for digit as it keeps them. */
  readonly wholeNumbers?: ReadonlySet<number>;
}

/** Why a file cannot be read at all; the screens word each. */
export type UnreadableReason =
  'notUtf8' | 'notWorkbook' | 'tooLarge' | 'formulaError' | 'cellTooLong' | 'badQuoting';

export class CsvFault extends Error {
  constructor(
    readonly line: number,
    message: string,
    readonly reason: UnreadableReason,
  ) {
    super(message);
    this.name = 'CsvFault';
  }
}

/** The header names are fixed and hold neither mark, so the first line shows which one it is. */
function separatorOf(source: string): ',' | ';' {
  const end = source.indexOf('\n');
  const header = end === -1 ? source : source.slice(0, end);
  return header.includes(';') && !header.includes(',') ? ';' : ',';
}

export function readCsv(text: string): CsvRecord[] {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const separator = separatorOf(source);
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
    } else if (char === separator) {
      endField();
    } else if (char === '\n' || (char === '\r' && source[at + 1] === '\n')) {
      if (char === '\r') at += 1;
      endRecord();
      line += 1;
      startedOn = line;
    } else if (closed) {
      throw new CsvFault(line, 'Text follows a closing quote.', 'badQuoting');
    } else if (char === '"') {
      if (field !== '')
        throw new CsvFault(line, 'A quote starts in the middle of a value.', 'badQuoting');
      quoted = true;
    } else {
      field += char;
    }
  }
  if (quoted) throw new CsvFault(startedOn, 'A quoted value is never closed.', 'badQuoting');
  if (field !== '' || fields.length > 0 || closed) endRecord();
  return records;
}
