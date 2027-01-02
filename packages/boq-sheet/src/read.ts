/**
 * The first sheet of an Excel workbook, or a CSV file, as rows of text. Nothing is evaluated: a
 * formula cell gives its stored result, and a text that looks like a formula stays text.
 */
import { SaxesParser } from 'saxes';
import { SheetError } from './errors.js';
import { openZip, type Parts } from './zip.js';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 20_000;
/** The longest cell of a spreadsheet. */
export const MAX_CELL_CHARS = 32_767;
const MAX_COLUMNS = 64;
/** Across the file: 20 filled columns in every row. */
const MAX_CELLS = 400_000;
/** Across the file. A text that many cells share counts each time. */
const MAX_TEXT_CHARS = 16 * 1024 * 1024;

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

/** What the cells of one file may come to, counted before a cell is looked at again. */
class CellBudget {
  private cells = 0;
  private chars = 0;

  take(cell: string, line: number): string {
    if (cell.length > MAX_CELL_CHARS) throw new SheetError('CELL_TOO_LONG', line);
    this.cells += 1;
    this.chars += cell.length;
    if (this.cells > MAX_CELLS || this.chars > MAX_TEXT_CHARS) {
      throw new SheetError('TOO_LARGE', line);
    }
    return cell;
  }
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
  const token = /"([^"]*(?:""[^"]*)*)"|([^",\r\n]*)/y;
  const budget = new CellBudget();
  let cells: string[] = [];
  let line = 1;
  let started = 1;
  let at = 0;
  while (at < text.length) {
    token.lastIndex = at;
    const match = token.exec(text);
    const quoted = match?.[1];
    const cell = quoted === undefined ? (match?.[2] ?? '') : quoted.replaceAll('""', '"');
    if (cells.length < MAX_COLUMNS) cells.push(budget.take(cell, started));
    line += quoted === undefined ? 0 : quoted.split('\n').length - 1;
    at = token.lastIndex;
    const after = text[at];
    if (after === ',') {
      at += 1;
      if (at === text.length && cells.length < MAX_COLUMNS) cells.push('');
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

/** A workbook nests a handful of levels. */
const MAX_XML_DEPTH = 64;
/** Elements and attributes across the file: four for each of the cells it may hold, and room. */
const MAX_XML_NODES = 1_500_000;

/** What the XML of one file may cost to parse, whether or not any of it is a cell. */
class XmlBudget {
  private nodes = 0;

  count(depth = 0): void {
    this.nodes += 1;
    if (this.nodes > MAX_XML_NODES || depth > MAX_XML_DEPTH) throw new SheetError('TOO_LARGE');
  }
}

function walk(xml: string, budget: XmlBudget, on: XmlEvents): void {
  const parser = new SaxesParser();
  let depth = 0;
  // Counted as it is parsed: a tag with a million attributes never opens.
  parser.on('attribute', () => {
    budget.count();
  });
  parser.on('opentag', (tag) => {
    depth += 1;
    budget.count(depth);
    on.open?.(tag.name, tag.attributes);
  });
  parser.on('closetag', (tag) => {
    depth -= 1;
    on.close?.(tag.name);
  });
  parser.on('text', (text) => on.text?.(text));
  parser.write(xml).close();
}

function firstSheet(part: Parts, budget: XmlBudget): string {
  let id: string | undefined;
  walk(part('xl/workbook.xml') ?? '<none/>', budget, {
    open: (name, attributes) => {
      if (name === 'sheet') id ??= attributes['r:id'];
    },
  });
  let target: string | undefined;
  walk(part('xl/_rels/workbook.xml.rels') ?? '<none/>', budget, {
    open: (name, attributes) => {
      if (name === 'Relationship' && attributes['Id'] === id) target = attributes['Target'];
    },
  });
  const path = target?.startsWith('/') === true ? target.slice(1) : `xl/${target ?? ''}`;
  const sheet = part(path);
  if (sheet === undefined) throw new SheetError('NOT_A_WORKBOOK');
  return sheet;
}

function sharedStrings(xml: string, budget: XmlBudget): string[] {
  const strings: string[] = [];
  let current = '';
  let isText = false;
  walk(xml, budget, {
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

const PLAIN_NUMBER = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumFractionDigits: 20,
});

/** A stored number as a spreadsheet shows it: 15 significant digits, no exponent. */
function shownNumber(stored: string): string {
  const number = Number(stored);
  if (!Number.isFinite(number)) return stored;
  return PLAIN_NUMBER.format(Number(number.toPrecision(15)));
}

/** `B3` is the second column. */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? '') {
    column = column * 26 + (letter.charCodeAt(0) - 64);
  }
  return column - 1;
}

function sheetRows(xml: string, strings: readonly string[], xmlBudget: XmlBudget): SheetRow[] {
  const rows: SheetRow[] = [];
  let line = 0;
  let cells: string[] = [];
  let column = 0;
  let type = '';
  let value = '';
  let isValue = false;
  const budget = new CellBudget();
  walk(xml, xmlBudget, {
    open: (name, attributes) => {
      if (name === 'row') {
        line = Number(attributes['r'] ?? line + 1);
        if (!Number.isSafeInteger(line) || line < 1) throw new SheetError('NOT_A_WORKBOOK');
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
    // Bounded here, before anything converts it: a long number can show as a short one.
    text: (text) => {
      if (!isValue) return;
      value += text;
      if (value.length > MAX_CELL_CHARS) throw new SheetError('CELL_TOO_LONG', line);
    },
    close: (name) => {
      if (name === 'v' || name === 't') isValue = false;
      if (name === 'c' && value !== '' && column < MAX_COLUMNS) {
        while (cells.length < column) cells.push('');
        const stored = type === 's' ? (strings[Number(value)] ?? '') : value;
        cells[column] = budget.take(type === 'n' ? shownNumber(stored) : stored, line);
      }
      // A value and a row are used once, however many closing tags follow them.
      if (name === 'c') value = '';
      if (name === 'row') {
        collect(rows, line, cells);
        cells = [];
      }
    },
  });
  return rows;
}

function readWorkbook(bytes: Uint8Array): SheetRow[] {
  try {
    const part = openZip(bytes);
    const budget = new XmlBudget();
    const sheet = firstSheet(part, budget);
    const strings = sharedStrings(part('xl/sharedStrings.xml') ?? '<sst/>', budget);
    return sheetRows(sheet, strings, budget);
  } catch (cause) {
    if (cause instanceof SheetError) throw cause;
    throw new SheetError('NOT_A_WORKBOOK', undefined, { cause });
  }
}
