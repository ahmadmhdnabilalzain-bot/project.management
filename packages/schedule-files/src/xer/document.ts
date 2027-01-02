/**
 * An XER file held as its own lines, so that whatever is not changed stays byte for byte. Text is
 * latin1 here: one character is one byte. {@link encoder} turns new values into those bytes.
 */
import type { CodePage, Decoded } from '../decode.js';
import { ScheduleFileError } from '../errors.js';
import { assertLines } from './tables.js';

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

/** A line that opens a table, names its fields or holds a row. */
const MARKED = /^%[TFR](?:\t|$)/;

/** Fields that only repeat what the file says elsewhere. */
const IMPLIED: ReadonlySet<string> = new Set(['proj_id', 'pred_proj_id', 'proj_node_flag']);

const noColumn = (): ScheduleFileError =>
  new ScheduleFileError('FILE_CANNOT_HOLD', 'The file has no column for a value that changed.');

export class XerDocument {
  private readonly lines: Line[];
  private readonly tables = new Map<string, Table>();
  private readonly newline: string;

  constructor(bytes: Uint8Array) {
    const text = Buffer.from(bytes).toString('latin1');
    assertLines(text);
    this.newline = /\r\n|\n|\r/.exec(text)?.[0] ?? '\r\n';
    this.lines = [...text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)]
      .filter((match) => match[0] !== '')
      .map(([, line = '', end = '']) => ({ text: line, end, added: [] }));
    let table: Table | undefined;
    for (const line of this.lines) {
      // Only these are split: any other line is kept whole, however many tabs it holds.
      if (!MARKED.test(line.text)) continue;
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

  /**
   * Writes a field. A file is not given columns it did not export, so a value it has no column
   * for is refused: dropping it would lose the edit without a word.
   */
  set(row: Row, field: string, value: string): void {
    const at = row.table.fields.indexOf(field);
    if (at === -1) {
      if (value !== '') throw noColumn();
      return;
    }
    const values = row.text.split('\t');
    while (values.length <= at + 1) values.push('');
    values[at + 1] = value;
    row.text = values.join('\t');
  }

  /** For what the other product calculates again by itself. */
  setIfHeld(row: Row, field: string, value: string): void {
    if (row.table.fields.includes(field)) this.set(row, field, value);
  }

  append(name: string, fields: readonly string[], record: Readonly<Record<string, string>>): Row {
    const table = this.tables.get(name) ?? this.addTable(name, fields);
    const lost = Object.entries(record).some(
      ([field, value]) => value !== '' && !IMPLIED.has(field) && !table.fields.includes(field),
    );
    if (lost) throw noColumn();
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

/** The bytes of one code page by the character each stands for. */
function byteOf(page: CodePage): ReadonlyMap<string, number> {
  const decoder = new TextDecoder(page);
  return new Map(
    Array.from({ length: 256 }, (_, byte) => [decoder.decode(Uint8Array.of(byte)), byte]),
  );
}

const cannotHold = (): ScheduleFileError =>
  new ScheduleFileError(
    'FILE_CANNOT_HOLD',
    'The file uses a code page that cannot hold a character of the programme.',
  );

/** New text as the bytes of the file, without anything that would break a line or a field. */
export function encoder(codePage: Decoded['codePage']): (value: string) => string {
  const bytes = codePage === 'ascii' || codePage === 'utf-8' ? undefined : byteOf(codePage);
  return (value) => {
    const clean = value.replace(/\p{Cc}+/gu, ' ');
    if (codePage === 'utf-8') return Buffer.from(clean, 'utf8').toString('latin1');
    return Array.from(clean)
      .map((character) => {
        // A file with plain characters only does not show its code page: none is assumed.
        const byte = bytes?.get(character) ?? character.charCodeAt(0);
        if (bytes === undefined ? byte > 0x7f : !bytes.has(character)) throw cannotHold();
        return String.fromCharCode(byte);
      })
      .join('');
  };
}
