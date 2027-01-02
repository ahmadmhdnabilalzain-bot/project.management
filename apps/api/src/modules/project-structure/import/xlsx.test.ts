/** A workbook comes from outside: what a hostile one may cost, and what is never read from it. */
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { CsvFault, readCsv } from './csv.js';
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
const NOT_A_WORKBOOK = new CsvFault(1, 'The file is not an Excel workbook (.xlsx).', 'notWorkbook');

describe('readXlsx with a workbook saved by LibreOffice', () => {
  // Arabic, a numeric code, two formulas and empty cells.
  const saved = readFileSync(new URL('fixtures/libreoffice.xlsx', import.meta.url));

  it('reads what was typed as text, and refuses the code typed as a number', () => {
    const { rows, faults } = readStructureRecords(() => readXlsx(saved));

    expect(rows).toMatchObject([
      { line: 2, key: 'P1', nameEn: 'Plot one & two', nameAr: 'القطعة الأولى' },
    ]);
    expect(faults).toMatchObject([{ line: 3, column: 'code', code: 'NOT_TEXT' }]);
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
      new CsvFault(2, 'A cell holds more than 1000 characters.', 'cellTooLong'),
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
      new CsvFault(2, 'A cell holds a formula error.', 'formulaError'),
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

describe('readXlsx with codes Excel has turned into numbers', () => {
  // Excel keeps 1.1 as 1.1000000000000001, 001 as 1 and a date as its day number.
  const numberCell = (stored: string) => `<c><v>${stored}</v></c>`;
  // As a program writes them: each cell says where it is, and an empty one is left out.
  const placed = (cells: readonly string[]) =>
    cells.map((cell, at) => cell.replace('<c', `<c r="${'ABCD'.charAt(at)}2"`));
  const sheetWith = (...cells: string[]) =>
    book({ 'xl/worksheets/sheet1.xml': sheetOf(row(HEADER.map(text)) + row(placed(cells))) });
  const faultsOf = (file: Uint8Array) =>
    readStructureRecords(() => readXlsx(file)).faults.map(({ line, column, code }) => ({
      line,
      column,
      code,
    }));

  it.each([
    ['a number', numberCell('1.1000000000000001')],
    ['a number with its type written', '<c t="n"><v>1</v></c>'],
    ['a date', '<c s="3"><v>46388</v></c>'],
    ['a true or false', '<c t="b"><v>1</v></c>'],
  ])('refuses %s as a code, naming the row and the column', (_, cell) => {
    const file = sheetWith(cell, '', text('Plot'), text('plot'));

    expect(faultsOf(file)).toEqual([{ line: 2, column: 'code', code: 'NOT_TEXT' }]);
  });

  it('refuses a number as a parent code too', () => {
    const file = sheetWith(text('B1'), numberCell('1'), text('Tower'), text('building'));

    expect(faultsOf(file)).toEqual([{ line: 2, column: 'parent_code', code: 'NOT_TEXT' }]);
  });

  it.each([
    ['a number with decimals', numberCell('12.5')],
    ['a date', '<c s="3"><v>46388</v></c>'],
  ])('refuses %s as a name, naming the row and the column', (_, cell) => {
    const file = sheetWith(text('P1'), '', cell, text('plot'));

    expect(faultsOf(file)).toEqual([{ line: 2, column: 'name_en', code: 'NOT_TEXT' }]);
  });
});

describe('readXlsx with a cell far to the right', () => {
  const at = (reference: string) => `<c r="${reference}" t="inlineStr"><is><t>x</t></is></c>`;
  const widthWith = (reference: string) =>
    readXlsx(book({ 'xl/worksheets/sheet1.xml': sheetOf(row([at('A1'), at(reference)])) }))[0]
      ?.fields.length;

  it('keeps the 64th column and leaves the next one, and anything past it, unread', () => {
    // BL is the 64th column, BM the 65th; ZZZZZZ would be 321 million empty fields.
    expect([widthWith('BL1'), widthWith('BM1'), widthWith('ZZZZZZ1')]).toEqual([64, 1, 1]);
  });
});

describe('readXlsx with prefixed tags', () => {
  it('reads a workbook whose elements carry a namespace prefix', () => {
    const cell = (value: string) => `<x:c t="inlineStr"><x:is><x:t>${value}</x:t></x:is></x:c>`;
    const line = (cells: readonly string[]) => `<x:row>${cells.map(cell).join('')}</x:row>`;
    const file = book({
      'xl/workbook.xml':
        '<x:workbook xmlns:x="m" xmlns:d="r"><x:sheets><x:sheet name="S" d:id="rId1"/></x:sheets></x:workbook>',
      'xl/worksheets/sheet1.xml': `<x:worksheet><x:sheetData>${line(HEADER)}${line(['P1', '', 'Plot', 'plot'])}</x:sheetData></x:worksheet>`,
    });

    expect(readStructureRecords(() => readXlsx(file)).rows).toMatchObject([{ key: 'P1' }]);
  });
});

describe('why a file cannot be read', () => {
  it.each([
    ['notWorkbook', () => readXlsx(strToU8('PK nonsense'))],
    [
      'formulaError',
      () =>
        readXlsx(
          book({
            'xl/worksheets/sheet1.xml': sheetOf(row(['<c t="e"><v>#REF!</v></c>'])),
          }),
        ),
    ],
    ['badQuoting', () => readCsv('a,"b')],
  ] as const)('says %s', (reason, read) => {
    expect(readStructureRecords(read).faults).toMatchObject([
      { code: 'UNREADABLE', params: { reason } },
    ]);
  });
});

describe('codes kept as typed', () => {
  const codesOf = (url: URL) => readStructureRecords(() => readXlsx(readFileSync(url)));

  it('are read from a LibreOffice workbook whose code columns are text', () => {
    const { rows, faults } = codesOf(new URL('fixtures/libreoffice-text.xlsx', import.meta.url));

    expect(faults).toEqual([]);
    expect(rows.map((one) => one.key)).toEqual(['001', '001/1.10']);
  });

  // The file the set-up screen offers (scripts/make_structure_template.py).
  const template = new URL(
    '../../../../../web/public/templates/work-packages-and-places.xlsx',
    import.meta.url,
  );

  it("are what the screen's template asks for: its columns are read, its examples left out", () => {
    expect(codesOf(template)).toEqual({ rows: [], faults: [], exampleRows: 5 });
  });

  it("stay text in the screen's template", () => {
    const parts = unzipSync(readFileSync(template));
    const part = (name: string) => strFromU8(parts[name] ?? new Uint8Array());

    expect(part('xl/styles.xml')).toMatch(
      /<cellXfs count="2"><xf numFmtId="0"[^>]*\/><xf numFmtId="49"/,
    );
    expect(part('xl/worksheets/sheet1.xml')).toMatch(/<col min="1" max="1"[^>]*style="1"\/>/);
    expect(part('xl/worksheets/sheet1.xml')).toMatch(/<col min="2" max="2"[^>]*style="1"\/>/);
  });
});

describe('a number in the cell of a name', () => {
  // Formats: 0 General, 1 "0", 49 "@", 14 a date, 10 a percentage, 164 one of the file's own.
  const FORMATS = [0, 1, 49, 14, 10, 164];
  const styles = `<styleSheet><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="${String(FORMATS.length)}">${FORMATS.map((id) => `<xf numFmtId="${String(id)}"/>`).join('')}</cellXfs></styleSheet>`;

  const read = (name: string, code = text('F12')) =>
    readStructureRecords(() =>
      readXlsx(
        book({
          'xl/styles.xml': styles,
          'xl/worksheets/sheet1.xml': sheetOf(
            row(HEADER.map(text)) + row([code, text(''), name, text('floor')]),
          ),
        }),
      ),
    );

  it.each([
    ['a plain number', '<c><v>12</v></c>'],
    ['a number marked as one', '<c t="n" s="0"><v>12</v></c>'],
    ['a number without decimals shown', '<c s="1"><v>12</v></c>'],
    ['a number in a column formatted as text afterwards', '<c s="2"><v>12</v></c>'],
  ])('is taken as it is shown: %s', (_, cell) => {
    const { rows, faults } = read(cell);

    expect(faults).toEqual([]);
    expect(rows).toMatchObject([{ nameEn: '12' }]);
  });

  it.each([
    ['a date', '<c s="3"><v>46388</v></c>'],
    ['a percentage', '<c s="4"><v>12</v></c>'],
    ['a format of the file', '<c s="5"><v>12</v></c>'],
    ['a style the file does not have', '<c s="9"><v>12</v></c>'],
    ['decimals', '<c><v>1.5</v></c>'],
    ['a number too long to be shown whole', '<c><v>123456789012</v></c>'],
    ['true or false', '<c t="b"><v>1</v></c>'],
    ['a date written as one', '<c t="d"><v>2027-01-02</v></c>'],
  ])('is refused, naming the cell: %s', (_, cell) => {
    const { rows, faults } = read(cell);

    expect(rows).toEqual([]);
    expect(faults).toMatchObject([{ line: 2, column: 'name_en', code: 'NOT_TEXT' }]);
  });

  it('stays refused for a code', () => {
    const { faults } = read(text('Twelve'), '<c><v>12</v></c>');

    expect(faults).toMatchObject([{ column: 'code', code: 'NOT_TEXT' }]);
  });
});
