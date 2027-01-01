/** A workbook comes from outside: what a hostile one may cost, and what is never read from it. */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { CsvFault } from './csv.js';
import { MAX_ROWS, readStructureFile, readStructureRecords } from './structure-file.js';
import { readXlsx } from './xlsx.js';

const HEADER = ['code', 'parent_code', 'name_en', 'node_type'];
const text = (value: string) => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
const row = (cells: readonly string[]) => `<row>${cells.join('')}</row>`;
const sheetOf = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
const GOOD = sheetOf(row(HEADER.map(text)) + row(['P1', '', 'Plot', 'plot'].map(text)));

function book(parts: Record<string, string> = {}): Uint8Array {
  const all: Record<string, string> = {
    'xl/workbook.xml':
      '<workbook xmlns:r="r"><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': GOOD,
    ...parts,
  };
  const zipped: Zippable = {};
  for (const [name, content] of Object.entries(all)) zipped[name] = strToU8(content);
  return zipSync(zipped);
}

const MEGABYTE = 1024 * 1024;
const NOT_A_WORKBOOK = new CsvFault(1, 'The file is not an Excel workbook (.xlsx).');

describe('readXlsx with a workbook saved by LibreOffice', () => {
  // Arabic, a numeric code, two formulas and empty cells.
  const saved = readFileSync(new URL('fixtures/libreoffice.xlsx', import.meta.url));

  it('reads every row as it shows in the program', () => {
    const { rows, faults } = readStructureRecords(() => readXlsx(saved));

    expect(faults).toEqual([]);
    expect(rows).toMatchObject([
      { line: 2, key: 'P1', nameEn: 'Plot one & two', nameAr: 'القطعة الأولى' },
      { line: 3, key: 'P1/101', nameEn: 'Tower A', nameAr: null },
    ]);
  });
});

describe('readXlsx with a hostile file', () => {
  it('unpacks the first sheet only, whatever else the archive holds', () => {
    const others = Object.fromEntries(
      [2, 3, 4].map((at) => [`xl/worksheets/sheet${String(at)}.xml`, ' '.repeat(9 * MEGABYTE)]),
    );

    expect(readXlsx(book(others))).toHaveLength(2);
  });

  it('refuses a part that unpacks to more than the limit', () => {
    const bomb = book({ 'xl/worksheets/sheet1.xml': sheetOf(' '.repeat(9 * MEGABYTE)) });

    expect(bomb.length).toBeLessThan(100 * 1024);
    expect(() => readXlsx(bomb)).toThrow(NOT_A_WORKBOOK);
  });

  it('refuses a part given twice', () => {
    // Same-length names, so one can be renamed over the other in the archive.
    const twice = book({ 'xl/worksheets/sheet2.xml': GOOD });
    const renamed = Buffer.from(twice)
      .toString('latin1')
      .replaceAll('worksheets/sheet2.xml', 'worksheets/sheet1.xml');

    expect(() => readXlsx(Buffer.from(renamed, 'latin1'))).toThrow(NOT_A_WORKBOOK);
  });

  it('expands no entity a document declares', () => {
    const laughs =
      '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]>' +
      sheetOf(row([text('&b;')]));

    expect(() => readXlsx(book({ 'xl/worksheets/sheet1.xml': laughs }))).toThrow(NOT_A_WORKBOOK);
  });

  it('refuses a cell too long to be a value, however often it is repeated', () => {
    const shared = `<sst><si><t>${'a'.repeat(2 * MEGABYTE)}</t></si></sst>`;
    const cells = row(HEADER.map(() => '<c t="s"><v>0</v></c>'));
    const file = book({
      'xl/sharedStrings.xml': shared,
      'xl/worksheets/sheet1.xml': sheetOf(row(HEADER.map(text)) + cells.repeat(4000)),
    });

    expect(() => readXlsx(file)).toThrow(
      new CsvFault(2, 'A cell holds more than 1000 characters.'),
    );
  });

  it('reads what a formula gave, never the formula', () => {
    const formula = '<c t="str"><f>CONCATENATE("P","1")</f><v>P1</v></c>';
    const sheet = sheetOf(row(HEADER.map(text)) + row([formula]));

    expect(readXlsx(book({ 'xl/worksheets/sheet1.xml': sheet }))[1]?.fields[0]).toBe('P1');
  });

  it('refuses a formula that failed, so that no name is "#REF!"', () => {
    const sheet = sheetOf(row(HEADER.map(text)) + row(['<c t="e"><f>A0</f><v>#REF!</v></c>']));

    expect(() => readXlsx(book({ 'xl/worksheets/sheet1.xml': sheet }))).toThrow(
      new CsvFault(2, 'A cell holds a formula error.'),
    );
  });

  it('stops collecting rows past the limit, which is then said', () => {
    const rows = row(HEADER.map(text)) + row([text('A')]).repeat(MAX_ROWS * 3);
    const file = book({ 'xl/worksheets/sheet1.xml': sheetOf(rows) });

    expect(readXlsx(file)).toHaveLength(MAX_ROWS + 2);
    expect(readStructureRecords(() => readXlsx(file)).faults[0]?.code).toBe('TOO_MANY_ROWS');
  });
});

describe('a CSV header made to cost', () => {
  it('is refused at once, naming only the first columns', () => {
    const header = Array.from({ length: 150_000 }, (_, at) => `c${String(at)}`).join(',');
    const started = performance.now();

    const { faults } = readStructureFile(header);

    expect(performance.now() - started).toBeLessThan(2000);
    expect(faults.map((one) => one.code)).toContain('UNKNOWN_COLUMN');
    expect(faults[0]?.message.length).toBeLessThan(500);
  });
});
