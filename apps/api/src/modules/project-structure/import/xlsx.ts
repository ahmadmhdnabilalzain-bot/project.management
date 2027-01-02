/**
 * The first sheet of an Excel workbook (.xlsx) as the records a CSV would give, so that one set
 * of rules reads both. Values only: no formula is evaluated, the stored result is read. A cell
 * that holds a number is marked as one: what it stores is not what was typed (001 is kept as 1,
 * 1.1 as 1.1000000000000001), so the rules refuse it where that matters. A whole number shown as
 * it is kept is marked besides, for the places where it is a name.
 */
import { strFromU8, unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { CsvFault, type CsvRecord } from './csv.js';
import { MAX_ROWS } from './structure-file.js';

/** A part that unpacks to more than this is not a structure file (and may be a bomb). */
const MAX_PART_BYTES = 8 * 1024 * 1024;
const MAX_COLUMNS = 64;
/** Far above any value of this file. One shared string can stand in thousands of cells. */
const MAX_CELL_LENGTH = 1000;
const NOT_A_WORKBOOK = 'The file is not an Excel workbook (.xlsx).';
const notAWorkbook = () => new CsvFault(1, NOT_A_WORKBOOK, 'notWorkbook');
/** Cell types that hold text. Every other one (a number, a date, true or false) is not as typed. */
const TEXT_TYPES = new Set(['s', 'str', 'inlineStr']);
/** "General", "0" and "@": the built-in formats that show a whole number as its digits. */
const PLAIN_FORMATS = new Set(['0', '1', '49']);
/** A longer number is shown as 1.23457E+11 by "General". */
const WHOLE_NUMBER = /^-?\d{1,11}$/;

/** `x:row` is `row`: some programs write the main namespace with a prefix. */
const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

/** A workbook is a ZIP archive; a CSV never starts like one. */
export const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b;

interface Element {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
}

function walk(
  xml: string,
  on: {
    open?: (element: Element) => void;
    close?: (name: string) => void;
    text?: (t: string) => void;
  },
): void {
  const parser = new SaxesParser();
  parser.on('opentag', (tag) =>
    on.open?.({ name: localName(tag.name), attributes: tag.attributes }),
  );
  parser.on('closetag', (tag) => on.close?.(localName(tag.name)));
  parser.on('text', (text) => on.text?.(text));
  parser.write(xml).close();
}

/**
 * Gives one part of the archive at a time, so that only the parts that are read are ever unpacked:
 * the limit is per part, and there are three of them, the shared strings and the styles.
 */
function unpack(bytes: Uint8Array): (name: string) => string | undefined {
  return (name) => {
    let found = 0;
    const files = unzipSync(bytes, {
      filter: (file) => {
        if (file.name !== name) return false;
        found += 1;
        if (found > 1 || file.originalSize > MAX_PART_BYTES) throw notAWorkbook();
        return true;
      },
    });
    const part = files[name];
    return part === undefined ? undefined : strFromU8(part);
  };
}

function firstSheetPath(part: (name: string) => string | undefined): string {
  let id: string | undefined;
  walk(part('xl/workbook.xml') ?? '<none/>', {
    open: ({ name, attributes }) => {
      // The id of the relationship: the one attribute of `sheet` whose name ends in `:id`.
      if (name === 'sheet') {
        id ??= Object.entries(attributes).find(([key]) => key.endsWith(':id'))?.[1];
      }
    },
  });
  let target: string | undefined;
  walk(part('xl/_rels/workbook.xml.rels') ?? '<none/>', {
    open: ({ name, attributes }) => {
      if (name === 'Relationship' && attributes['Id'] === id) target = attributes['Target'];
    },
  });
  if (target === undefined) throw notAWorkbook();
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current = '';
  let isText = false;
  walk(xml, {
    open: ({ name }) => {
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

/** The number format of each cell style, in the order a cell refers to them. */
function cellFormats(xml: string): string[] {
  const formats: string[] = [];
  let isCellStyle = false;
  walk(xml, {
    open: ({ name, attributes }) => {
      if (name === 'cellXfs') isCellStyle = true;
      if (name === 'xf' && isCellStyle) formats.push(attributes['numFmtId'] ?? '0');
    },
    close: (name) => {
      if (name === 'cellXfs') isCellStyle = false;
    },
  });
  return formats;
}

/** `B3` is the second column. */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? '') {
    column = column * 26 + (letter.charCodeAt(0) - 64);
  }
  return column - 1;
}

/** What a cell holds, from its stored value: text, a shared string, or a formula's last result. */
function cellValue(line: number, type: string, value: string, strings: readonly string[]): string {
  if (type === 'e') throw new CsvFault(line, 'A cell holds a formula error.', 'formulaError');
  const text = type === 's' ? (strings[Number(value)] ?? '') : value;
  if (text.length > MAX_CELL_LENGTH) {
    const message = `A cell holds more than ${String(MAX_CELL_LENGTH)} characters.`;
    throw new CsvFault(line, message, 'cellTooLong');
  }
  return text;
}

function sheetRecords(
  xml: string,
  strings: readonly string[],
  formats: readonly string[],
): CsvRecord[] {
  const records: CsvRecord[] = [];
  let line = 0;
  let fields: string[] = [];
  let numeric = new Set<number>();
  let wholeNumbers = new Set<number>();
  let style = 0;
  let column = -1;
  let type = '';
  let value = '';
  let isValue = false;
  walk(xml, {
    open: ({ name, attributes }) => {
      // One past the limit, so that the reader of the rows can say there are too many.
      if (records.length >= MAX_ROWS + 2) return;
      if (name === 'row') {
        line = Number(attributes['r'] ?? line + 1);
        fields = [];
        numeric = new Set();
        wholeNumbers = new Set();
        column = -1;
      }
      if (name === 'c') {
        // Without a reference a cell is the next one, whether or not the last held anything.
        const referred = columnOf(attributes['r'] ?? '');
        column = referred < 0 ? column + 1 : referred;
        type = attributes['t'] ?? '';
        style = Number(attributes['s'] ?? 0);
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
        while (fields.length < column) fields.push('');
        fields[column] = cellValue(line, type, value, strings);
        if (!TEXT_TYPES.has(type)) numeric.add(column);
        // Without styles every cell is "General"; a style the file does not have is nobody's.
        const format = formats.length === 0 && style === 0 ? '0' : formats[style];
        if ((type === '' || type === 'n') && PLAIN_FORMATS.has(format ?? '')) {
          if (WHOLE_NUMBER.test(value)) wholeNumbers.add(column);
        }
      }
      // A row with nothing in it is not a record.
      if (name === 'row' && records.length < MAX_ROWS + 2) {
        if (fields.some((field) => field.trim() !== ''))
          records.push({ line, fields, numeric, wholeNumbers });
      }
    },
  });
  return records;
}

export function readXlsx(bytes: Uint8Array): CsvRecord[] {
  let records: CsvRecord[];
  try {
    const part = unpack(bytes);
    const sheet = part(firstSheetPath(part));
    if (sheet === undefined) throw notAWorkbook();
    records = sheetRecords(
      sheet,
      sharedStrings(part('xl/sharedStrings.xml') ?? '<sst/>'),
      cellFormats(part('xl/styles.xml') ?? '<styleSheet/>'),
    );
  } catch (error) {
    if (error instanceof CsvFault) throw error;
    throw notAWorkbook();
  }
  // Excel leaves trailing empty cells out: each row is as wide as the header at least.
  const width = records[0]?.fields.length ?? 0;
  return records.map((record) => ({
    ...record,
    fields: [
      ...record.fields,
      ...Array<string>(Math.max(width - record.fields.length, 0)).fill(''),
    ],
  }));
}
