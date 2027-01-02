/** The file is untrusted: what it costs to read is bounded, whatever it declares about itself. */
import { strToU8, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { SheetError } from './errors.js';
import { MAX_CELL_CHARS, MAX_ROWS, readSheet } from './read.js';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof SheetError ? error.code : 'other';
  }
  return 'accepted';
};

const PARTS: Zippable = {
  'xl/workbook.xml': strToU8('<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels': strToU8(
    '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  ),
};
const sheetOf = (data: string) => strToU8(`<worksheet><sheetData>${data}</sheetData></worksheet>`);
const ONE_CELL = '<row r="1"><c r="A1"><v>1</v></c></row>';

/** Rewrites the size each central directory record declares for the part unpacked. */
function declaring(bytes: Uint8Array, part: string, size: number): Uint8Array {
  const copy = Buffer.from(bytes);
  for (let at = 0; at + 46 < copy.length; at += 1) {
    if (copy.readUInt32LE(at) !== 0x02014b50) continue;
    const name = copy.toString('utf8', at + 46, at + 46 + copy.readUInt16LE(at + 28));
    if (name === part) copy.writeUInt32LE(size, at + 24);
  }
  return copy;
}

describe('a workbook that costs more than it says', () => {
  it('is refused when a part unpacks past the bound, although it declares a small one', () => {
    const blank = ' '.repeat(40 * 1024 * 1024);
    const bytes = zipSync({
      ...PARTS,
      'xl/worksheets/sheet1.xml': sheetOf(blank + ONE_CELL),
    });
    const lying = declaring(bytes, 'xl/worksheets/sheet1.xml', 100);

    expect(code(() => readSheet(lying))).toBe('TOO_LARGE');
  });

  it('is refused when it holds more entries than a workbook has', () => {
    const many = Object.fromEntries(
      Array.from({ length: 1100 }, (_, index) => [`junk/${String(index)}`, strToU8('x')]),
    );
    const bytes = zipSync({ ...PARTS, ...many, 'xl/worksheets/sheet1.xml': sheetOf(ONE_CELL) });

    expect(code(() => readSheet(bytes))).toBe('TOO_LARGE');
  });

  it('is refused when one part is listed twice', () => {
    const bytes = zipSync({
      ...PARTS,
      'xl/worksheets/sheet1.xml': sheetOf(ONE_CELL),
      'xl/worksheets/sheet2.xml': sheetOf(ONE_CELL),
    });
    const twice = Buffer.from(
      Buffer.from(bytes).toString('latin1').replaceAll('sheet2.xml', 'sheet1.xml'),
      'latin1',
    );

    expect(code(() => readSheet(twice))).toBe('NOT_A_WORKBOOK');
  });
});

describe('XML that costs more to parse than to store', () => {
  const sheet = (data: string) => zipSync({ ...PARTS, 'xl/worksheets/sheet1.xml': sheetOf(data) });

  it('is refused when it nests deeper than a workbook does', () => {
    const bytes = sheet('<a>'.repeat(100) + '</a>'.repeat(100) + ONE_CELL);

    expect(code(() => readSheet(bytes))).toBe('TOO_LARGE');
  });

  it.each([
    ['elements', '<a/>'.repeat(1_500_001)],
    ['attributes', `<a ${'x="" '.repeat(1)}/>`.repeat(750_001)],
  ])('is refused when it holds more %s than a workbook does', (_, junk) => {
    expect(code(() => readSheet(sheet(junk + ONE_CELL)))).toBe('TOO_LARGE');
  });

  it('is refused when its parts unpack past eight megabytes', () => {
    const bytes = sheet(' '.repeat(9 * 1024 * 1024) + ONE_CELL);

    expect(code(() => readSheet(bytes))).toBe('TOO_LARGE');
  });
});

describe('cells that multiply', () => {
  const shared = (text: string, references: number) => {
    const cells = '<c t="s"><v>0</v></c>'.repeat(8);
    return zipSync({
      ...PARTS,
      'xl/sharedStrings.xml': strToU8(`<sst><si><t>${text}</t></si></sst>`),
      'xl/worksheets/sheet1.xml': sheetOf(`<row>${cells}</row>`.repeat(references / 8)),
    });
  };

  it('refuses a cell longer than a spreadsheet holds', () => {
    const long = 'x'.repeat(MAX_CELL_CHARS + 1);

    expect(code(() => readSheet(shared(long, 8)))).toBe('CELL_TOO_LONG');
    expect(code(() => readSheet(strToU8(`a,${long}\n`)))).toBe('CELL_TOO_LONG');
    expect(code(() => readSheet(shared('x'.repeat(MAX_CELL_CHARS), 8)))).toBe('accepted');
  });

  it('refuses one long text referred to again and again', () => {
    expect(code(() => readSheet(shared('x '.repeat(10_000), 8_000)))).toBe('TOO_LARGE');
  });

  it('refuses more cells than a bill has', () => {
    const row = `${'1,'.repeat(40)}1\n`;

    expect(code(() => readSheet(strToU8(row.repeat(MAX_ROWS))))).toBe('TOO_LARGE');
  });

  it('keeps no more than 64 cells of a CSV row', () => {
    expect(readSheet(strToU8(`${'a,'.repeat(100_000)}a\n`))[0]?.cells).toHaveLength(64);
  });

  it('reads a long quoted cell without giving up on it', () => {
    const text = 'a""'.repeat(10_000);

    expect(readSheet(strToU8(`"${text}"\n`))[0]?.cells[0]).toBe('a"'.repeat(10_000));
  });

  it('refuses a row number that is not one', () => {
    const bytes = zipSync({
      ...PARTS,
      'xl/worksheets/sheet1.xml': sheetOf('<row r="x"><c r="A1"><v>1</v></c></row>'),
    });

    expect(code(() => readSheet(bytes))).toBe('NOT_A_WORKBOOK');
  });
});

describe('a value is handled once, at its stored length', () => {
  const book = (data: string) => zipSync({ ...PARTS, 'xl/worksheets/sheet1.xml': sheetOf(data) });

  it('refuses a long stored number, however short it would show', () => {
    const long = `${'0'.repeat(MAX_CELL_CHARS)}1`;

    expect(code(() => readSheet(book(`<row><c><v>${long}</v></c></row>`)))).toBe('CELL_TOO_LONG');
  });

  it('refuses a long value that no cell ever closes around', () => {
    const long = '0'.repeat(MAX_CELL_CHARS + 1);

    expect(code(() => readSheet(book(`<row><v>${long}</v></row>`)))).toBe('CELL_TOO_LONG');
  });

  // Handled once per closing tag it would pass the bound on cells, and cost far more than that.
  it('takes the value of cells nested in cells once', () => {
    // As deep as a file may nest, in enough rows to pass the bound if each tag counted.
    const nested = `${'<c>'.repeat(59)}<v>5</v>${'</c>'.repeat(59)}`;

    const rows = readSheet(book(`<row>${nested}</row>`.repeat(7000)));

    expect(rows).toHaveLength(7000);
    expect(rows[0]?.cells).toEqual(['5']);
  });

  it('gives the cells of nested rows to one row only', () => {
    expect(readSheet(book('<row><row><row><c><v>5</v></c></row></row></row>'))).toHaveLength(1);
  });
});
