/**
 * An XER file held as its own lines, so that whatever is not changed stays byte for byte. Text is
 * latin1 here: one character is one byte. {@link encoder} turns new values into those bytes.
 */
import { ScheduleFileError } from '../errors.js';

export interface Row {
  readonly table: Table;
  text: string;
  readonly end: string;
  removed: boolean;
}

export interface Table {
  readonly name: string;
  fields: readonly string[];
  readonly rows: Row[];
  /** The line the next appended row goes after. */
  last: Line;
}

interface Line {
  text: string;
  readonly end: string;
  removed?: boolean;
  added: Row[];
}

export class XerDocument {
  private readonly lines: Line[];
  private readonly tables = new Map<string, Table>();
  private readonly newline: string;

  constructor(bytes: Uint8Array) {
    const text = Buffer.from(bytes).toString('latin1');
    this.newline = /\r\n|\n|\r/.exec(text)?.[0] ?? '\r\n';
    this.lines = [...text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)]
      .filter((match) => match[0] !== '')
      .map(([, line = '', end = '']) => ({ text: line, end, added: [] }));
    let table: Table | undefined;
    for (const line of this.lines) {
      const [mark, ...values] = line.text.split('\t');
      if (mark === '%T') {
        table = { name: (values[0] ?? '').trim(), fields: [], rows: [], last: line };
        this.tables.set(table.name, table);
      } else if (mark === '%F' && table !== undefined) {
        table.fields = values;
        table.last = line;
      } else if (mark === '%R' && table !== undefined) {
        table.rows.push(Object.assign(line, { table, removed: false }));
        table.last = line;
      }
    }
  }

  rows(name: string): readonly Row[] {
    return (this.tables.get(name)?.rows ?? []).filter((row) => !row.removed);
  }

  names(): readonly string[] {
    return [...this.tables.keys()];
  }

  get(row: Row, field: string): string {
    const at = row.table.fields.indexOf(field);
    return at === -1 ? '' : (row.text.split('\t')[at + 1] ?? '');
  }

  /** Writes a field the table has; a file is not given columns it did not export. */
  set(row: Row, field: string, value: string): void {
    const at = row.table.fields.indexOf(field);
    if (at === -1) return;
    const values = row.text.split('\t');
    while (values.length <= at + 1) values.push('');
    values[at + 1] = value;
    row.text = values.join('\t');
  }

  append(name: string, fields: readonly string[], record: Readonly<Record<string, string>>): Row {
    const table = this.tables.get(name) ?? this.addTable(name, fields);
    const text = ['%R', ...table.fields.map((field) => record[field] ?? '')].join('\t');
    const row: Row = { table, text, end: this.newline, removed: false };
    table.rows.push(row);
    table.last.added.push(row);
    return row;
  }

  toBytes(): Uint8Array {
    const out: string[] = [];
    for (const line of this.lines) {
      if (line.removed !== true) out.push(line.text, line.end === '' ? this.newline : line.end);
      for (const row of line.added) if (!row.removed) out.push(row.text, row.end);
    }
    // A last line without an end stays so when nothing follows it.
    const tail = this.lines.at(-1);
    if (tail?.end === '' && tail.added.length === 0) out.pop();
    return Buffer.from(out.join(''), 'latin1');
  }

  private addTable(name: string, fields: readonly string[]): Table {
    const head: Line = { text: `%T\t${name}`, end: this.newline, added: [] };
    const named: Line = { text: ['%F', ...fields].join('\t'), end: this.newline, added: [] };
    const end = this.lines.findIndex((line) => line.text.startsWith('%E'));
    this.lines.splice(end === -1 ? this.lines.length : end, 0, head, named);
    const table: Table = { name, fields, rows: [], last: named };
    this.tables.set(name, table);
    return table;
  }
}

const CP1252 = new TextDecoder('windows-1252');
const FROM_CP1252 = new Map(
  Array.from({ length: 256 }, (_, byte) => [CP1252.decode(Uint8Array.of(byte)), byte]),
);

const isUtf8 = (bytes: Uint8Array): boolean => {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return false;
  }
};

/** New text as the bytes of the file, without anything that would break a line or a field. */
export function encoder(original: Uint8Array): (value: string) => string {
  const utf8 = isUtf8(original);
  return (value) => {
    const clean = value.replace(/\p{Cc}+/gu, ' ');
    if (utf8) return Buffer.from(clean, 'utf8').toString('latin1');
    return Array.from(clean)
      .map((character) => {
        const byte = FROM_CP1252.get(character);
        if (byte === undefined) {
          throw new ScheduleFileError(
            'FILE_CANNOT_HOLD',
            'The file uses a code page that cannot hold a character of the programme.',
          );
        }
        return String.fromCharCode(byte);
      })
      .join('');
  };
}
