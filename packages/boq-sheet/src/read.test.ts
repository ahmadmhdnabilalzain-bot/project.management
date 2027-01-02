import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { SheetError } from './errors.js';
import { readSheet } from './read.js';
import { workbook } from './test-workbook.js';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof SheetError ? error.code : 'other';
  }
  return 'accepted';
};

describe('readSheet', () => {
  it('reads CSV with a byte-order mark, quotes and line breaks, keeping row numbers', () => {
    expect(readSheet(strToU8('﻿a,b\r\n\r\n"x, ""y""","two\nlines"\r\n'))).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 3, cells: ['x, "y"', 'two\nlines'] },
    ]);
  });

  it('reads the first sheet of a workbook, with empty cells kept in place', () => {
    expect(readSheet(workbook([['a', null, 'c'], [], ['d', 2]]))).toEqual([
      { line: 1, cells: ['a', '', 'c'] },
      { line: 3, cells: ['d', '2'] },
    ]);
  });

  it('gives a stored number as a spreadsheet shows it, without floating noise', () => {
    expect(readSheet(workbook([[0.1 + 0.2, 1e-7]]))[0]?.cells).toEqual(['0.3', '0.0000001']);
  });

  it('keeps a formula-looking text as typed', () => {
    expect(readSheet(strToU8('=1+1\n'))[0]?.cells).toEqual(['=1+1']);
  });

  it.each([
    ['ENCODING', new Uint8Array([0xff, 0xfe, 0x00])],
    ['QUOTING', strToU8('a,"b\n')],
    ['QUOTING', strToU8('a,b"c\n')],
    ['EMPTY', strToU8('\n\n')],
    ['NOT_A_WORKBOOK', zipSync({ 'x.txt': strToU8('x') })],
    ['NOT_A_WORKBOOK', new Uint8Array([0x50, 0x4b, 1, 2, 3])],
    ['TOO_LARGE', new Uint8Array(5 * 1024 * 1024 + 1)],
  ])('refuses with %s', (expected, bytes) => {
    expect(code(() => readSheet(bytes))).toBe(expected);
  });

  it('refuses a part that unpacks past the bound', () => {
    const bomb = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheet r:id="rId1"/></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet/>'),
      'xl/sharedStrings.xml': new Uint8Array(17 * 1024 * 1024),
    });
    expect(code(() => readSheet(bomb))).toBe('TOO_LARGE');
  });

  it('refuses more rows than a bill holds', () => {
    expect(code(() => readSheet(strToU8('a\n'.repeat(20_001))))).toBe('TOO_MANY_ROWS');
  });
});

describe('readSheet with other writers of workbooks', () => {
  const book = (sheetXml: string, target = 'worksheets/sheet1.xml') =>
    zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheet r:id="rId1"/></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8(
        `<Relationships><Relationship Id="rId1" Target="${target}"/></Relationships>`,
      ),
      'xl/worksheets/sheet1.xml': strToU8(sheetXml),
    });

  it('reads inline strings, cells without references and an absolute target', () => {
    const xml =
      '<worksheet><row><c t="inlineStr"><is><t>a</t></is></c><c t="str"><v>01</v></c></row></worksheet>';
    expect(readSheet(book(xml, '/xl/worksheets/sheet1.xml'))).toEqual([
      { line: 1, cells: ['a', '01'] },
    ]);
  });

  it('refuses a workbook whose first sheet is missing', () => {
    expect(code(() => readSheet(book('<worksheet/>', 'worksheets/none.xml')))).toBe(
      'NOT_A_WORKBOOK',
    );
  });

  it('refuses entities it was not given', () => {
    const xml = '<worksheet><row><c t="str"><v>&boom;</v></c></row></worksheet>';
    expect(code(() => readSheet(book(xml)))).toBe('NOT_A_WORKBOOK');
  });

  it('ends a CSV at a trailing comma with an empty cell', () => {
    expect(readSheet(strToU8('a,'))).toEqual([{ line: 1, cells: ['a', ''] }]);
  });
});
