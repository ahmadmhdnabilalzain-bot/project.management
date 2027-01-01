/**
 * The first sheet of an Excel workbook, or a CSV file, as rows of text. Nothing is evaluated: a
 * formula cell gives its stored result, and a text that looks like a formula stays text.
 */
import { strFromU8, unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 20_000;
const MAX_PART_BYTES = 16 * 1024 * 1024;
const MAX_COLUMNS = 64;

export type SheetReadCode =
  'TOO_LARGE' | 'TOO_MANY_ROWS' | 'ENCODING' | 'QUOTING' | 'EMPTY' | 'NOT_A_WORKBOOK';

export class SheetError extends Error {
  constructor(
    readonly code: SheetReadCode,
    readonly line?: number,
    options?: ErrorOptions,
  ) {
    super(`The file was refused: ${code}.`, options);
    this.name = 'SheetError';
  }
}

export interface SheetRow {
  /** The row of the file as the person sees it, from 1. */
  readonly line: number;
  readonly cells: readonly string[];
}

export function readSheet(bytes: Uint8Array): SheetRow[] {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new SheetError('TOO_LARGE');
  // A workbook is a ZIP archive; a CSV never starts like one.
  const rows = bytes[0] === 0x50 && bytes[1] === 0x4b ? readWorkbook(bytes) : readCsv(bytes);
  if (rows.length === 0) throw new SheetError('EMPTY');
  return rows;
}

function collect(rows: SheetRow[], line: number, cells: string[]): void {
  if (!cells.some((cell) => cell.trim() !== '')) return;
  if (rows.length === MAX_ROWS) throw new SheetError('TOO_MANY_ROWS', line);
  rows.push({ line, cells });
}

/* CSV (RFC 4180) */

function readCsv(bytes: Uint8Array): SheetRow[] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new SheetError('ENCODING', undefined, { cause });
  }
  const rows: SheetRow[] = [];
  const token = /"((?:[^"]|"")*)"|([^",\r\n]*)/y;
  let cells: string[] = [];
  let line = 1;
  let started = 1;
  let at = 0;
  while (at < text.length) {
    token.lastIndex = at;
    const match = token.exec(text);
    const quoted = match?.[1];
    cells.push(quoted === undefined ? (match?.[2] ?? '') : quoted.replaceAll('""', '"'));
    line += quoted === undefined ? 0 : quoted.split('\n').length - 1;
    at = token.lastIndex;
    const after = text[at];
    if (after === ',') {
      at += 1;
      if (at === text.length) cells.push('');
      continue;
    }
    // Anything else here is a quote that opens no cell or never closes.
    if (after !== undefined && after !== '\r' && after !== '\n') {
      throw new SheetError('QUOTING', started);
    }
    at += after === '\r' && text[at + 1] === '\n' ? 2 : 1;
    collect(rows, started, cells);
    cells = [];
    line += 1;
    started = line;
  }
  collect(rows, started, cells);
  return rows;
}

/* XLSX */

interface XmlEvents {
  readonly open?: (name: string, attributes: Readonly<Record<string, string>>) => void;
  readonly close?: (name: string) => void;
  readonly text?: (text: string) => void;
}

function walk(xml: string, on: XmlEvents): void {
  const parser = new SaxesParser();
  parser.on('opentag', (tag) => on.open?.(tag.name, tag.attributes));
  parser.on('closetag', (tag) => on.close?.(tag.name));
  parser.on('text', (text) => on.text?.(text));
  parser.write(xml).close();
}

type Parts = (name: string) => string | undefined;

function unpack(bytes: Uint8Array): Parts {
  const wanted =
    /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/;
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (file) => {
      if (!wanted.test(file.name)) return false;
      total += file.originalSize;
      if (total > MAX_PART_BYTES) throw new SheetError('TOO_LARGE');
      return true;
    },
  });
  return (name) => {
    const part = files[name];
    return part === undefined ? undefined : strFromU8(part);
  };
}

function firstSheet(part: Parts): string {
  let id: string | undefined;
  walk(part('xl/workbook.xml') ?? '<none/>', {
    open: (name, attributes) => {
      if (name === 'sheet') id ??= attributes['r:id'];
    },
  });
  let target: string | undefined;
  walk(part('xl/_rels/workbook.xml.rels') ?? '<none/>', {
    open: (name, attributes) => {
      if (name === 'Relationship' && attributes['Id'] === id) target = attributes['Target'];
    },
  });
  const path = target?.startsWith('/') === true ? target.slice(1) : `xl/${target ?? ''}`;
  const sheet = part(path);
  if (sheet === undefined) throw new SheetError('NOT_A_WORKBOOK');
  return sheet;
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current = '';
  let isText = false;
  walk(xml, {
    open: (name) => {
      if (name === 'si') current = '';
      isText = name === 't';
    },
    text: (text) => {
      if (isText) current += text;
    },
    close: (name) => {
      if (name === 't') isText = false;
      if (name === 'si') strings.push(current);
    },
  });
  return strings;
}

/** A stored number as a spreadsheet shows it: 15 significant digits, no exponent. */
function shownNumber(stored: string): string {
  const number = Number(stored);
  if (!Number.isFinite(number)) return stored;
  return Number(number.toPrecision(15)).toLocaleString('en-US', {
    useGrouping: false,
    maximumFractionDigits: 20,
  });
}

/** `B3` is the second column. */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? '') {
    column = column * 26 + (letter.charCodeAt(0) - 64);
  }
  return column - 1;
}

function sheetRows(xml: string, strings: readonly string[]): SheetRow[] {
  const rows: SheetRow[] = [];
  let line = 0;
  let cells: string[] = [];
  let column = 0;
  let type = '';
  let value = '';
  let isValue = false;
  walk(xml, {
    open: (name, attributes) => {
      if (name === 'row') {
        line = Number(attributes['r'] ?? line + 1);
        cells = [];
      }
      if (name === 'c') {
        column = columnOf(attributes['r'] ?? '');
        if (column < 0) column = cells.length;
        type = attributes['t'] ?? 'n';
        value = '';
      }
      isValue = name === 'v' || name === 't';
    },
    text: (text) => {
      if (isValue) value += text;
    },
    close: (name) => {
      if (name === 'v' || name === 't') isValue = false;
      if (name === 'c' && value !== '' && column < MAX_COLUMNS) {
        while (cells.length < column) cells.push('');
        if (type === 's') cells[column] = strings[Number(value)] ?? '';
        else cells[column] = type === 'n' ? shownNumber(value) : value;
      }
      if (name === 'row') collect(rows, line, cells);
    },
  });
  return rows;
}

function readWorkbook(bytes: Uint8Array): SheetRow[] {
  try {
    const part = unpack(bytes);
    return sheetRows(firstSheet(part), sharedStrings(part('xl/sharedStrings.xml') ?? '<sst/>'));
  } catch (cause) {
    if (cause instanceof SheetError) throw cause;
    throw new SheetError('NOT_A_WORKBOOK', undefined, { cause });
  }
}
