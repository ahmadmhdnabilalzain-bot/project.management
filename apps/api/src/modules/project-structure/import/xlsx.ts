/**
 * The first sheet of an Excel workbook (.xlsx) as the records a CSV would give, so that one set
 * of rules reads both. Values only: no formula is evaluated, the stored result is read. A number
 * is read as it is stored, so a code typed as a number loses its leading zeros.
 */
import { strFromU8, unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { CsvFault, type CsvRecord } from './csv.js';

/** A part that unpacks to more than this is not a structure file (and may be a bomb). */
const MAX_PART_BYTES = 8 * 1024 * 1024;
const MAX_COLUMNS = 64;
const NOT_A_WORKBOOK = 'The file is not an Excel workbook (.xlsx).';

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
  parser.on('opentag', (tag) => on.open?.({ name: tag.name, attributes: tag.attributes }));
  parser.on('closetag', (tag) => on.close?.(tag.name));
  parser.on('text', (text) => on.text?.(text));
  parser.write(xml).close();
}

function unpack(bytes: Uint8Array): (name: string) => string | undefined {
  const files = unzipSync(bytes, {
    filter: (file) => {
      const wanted =
        /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/;
      if (!wanted.test(file.name)) return false;
      if (file.originalSize > MAX_PART_BYTES) throw new CsvFault(1, NOT_A_WORKBOOK);
      return true;
    },
  });
  return (name) => {
    const part = files[name];
    return part === undefined ? undefined : strFromU8(part);
  };
}

function firstSheetPath(part: (name: string) => string | undefined): string {
  let id: string | undefined;
  walk(part('xl/workbook.xml') ?? '<none/>', {
    open: ({ name, attributes }) => {
      if (name === 'sheet') id ??= attributes['r:id'];
    },
  });
  let target: string | undefined;
  walk(part('xl/_rels/workbook.xml.rels') ?? '<none/>', {
    open: ({ name, attributes }) => {
      if (name === 'Relationship' && attributes['Id'] === id) target = attributes['Target'];
    },
  });
  if (target === undefined) throw new CsvFault(1, NOT_A_WORKBOOK);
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

/** `B3` is the second column. */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? '') {
    column = column * 26 + (letter.charCodeAt(0) - 64);
  }
  return column - 1;
}

function sheetRecords(xml: string, strings: readonly string[]): CsvRecord[] {
  const records: CsvRecord[] = [];
  let line = 0;
  let fields: string[] = [];
  let column = 0;
  let type = '';
  let value = '';
  let isValue = false;
  walk(xml, {
    open: ({ name, attributes }) => {
      if (name === 'row') {
        line = Number(attributes['r'] ?? line + 1);
        fields = [];
      }
      if (name === 'c') {
        column = columnOf(attributes['r'] ?? '');
        if (column < 0) column = fields.length;
        type = attributes['t'] ?? '';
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
        fields[column] = type === 's' ? (strings[Number(value)] ?? '') : value;
      }
      // A row with nothing in it is not a record.
      if (name === 'row' && fields.some((field) => field.trim() !== '')) {
        records.push({ line, fields });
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
    if (sheet === undefined) throw new CsvFault(1, NOT_A_WORKBOOK);
    records = sheetRecords(sheet, sharedStrings(part('xl/sharedStrings.xml') ?? '<sst/>'));
  } catch (error) {
    if (error instanceof CsvFault) throw error;
    throw new CsvFault(1, NOT_A_WORKBOOK);
  }
  // Excel leaves trailing empty cells out: each row is as wide as the header at least.
  const width = records[0]?.fields.length ?? 0;
  return records.map(({ line, fields }) => ({
    line,
    fields: [...fields, ...Array<string>(Math.max(width - fields.length, 0)).fill('')],
  }));
}
