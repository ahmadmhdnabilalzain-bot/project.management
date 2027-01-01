import { describe, expect, it } from 'vitest';
import { CsvError, parseCsv, readTable } from './csv.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const limits = { maxRows: 3, required: ['a', 'b'], known: ['a', 'b', 'c'] };

describe('parseCsv (RFC 4180)', () => {
  it('reads quoted fields with commas, quotes and line breaks', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ]);
  });

  it('keeps empty fields and ignores a final line break and blank lines', () => {
    expect(parseCsv('a,,c\n\n,,\n')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });

  it.each(['a,"b', 'a,b"c\n', '"a"b,c\n'])('refuses broken quoting: %j', (text) => {
    expect(() => parseCsv(text)).toThrow(CsvError);
  });
});

describe('readTable', () => {
  it('maps columns by name, in any order and case, and lists the ones it ignores', () => {
    const table = readTable(bytes('﻿B,A,Budgeted Cost\n2,1,900\n'), limits);

    expect(table.rows).toEqual([{ line: 2, cells: { a: '1', b: '2' } }]);
    expect(table.ignoredColumns).toEqual(['budgeted cost']);
  });

  it('trims cells and keeps a formula-looking cell as text', () => {
    const table = readTable(bytes('a,b\n =1+1 , @x \n'), limits);

    expect(table.rows[0]?.cells).toEqual({ a: '=1+1', b: '@x' });
  });

  it.each([
    ['not UTF-8', new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0xff, 0x2c, 0x31]), 'ENCODING'],
    ['empty', bytes(''), 'EMPTY'],
    ['only a header', bytes('a,b\n'), 'EMPTY'],
    ['a missing column', bytes('a,c\n1,2\n'), 'COLUMN_MISSING'],
    ['a column twice', bytes('a,b,A\n1,2,3\n'), 'COLUMN_TWICE'],
    ['too many rows', bytes('a,b\n1,1\n2,2\n3,3\n4,4\n'), 'TOO_MANY_ROWS'],
    ['a short row', bytes('a,b\n1\n'), 'ROW_SHAPE'],
    ['broken quoting', bytes('a,b\n"1,2\n'), 'QUOTING'],
    ['a NUL character', bytes('a,b\n1,\u0000\n'), 'ENCODING'],
  ])('refuses a file with %s', (_name, file, code) => {
    expect(() => readTable(file, limits)).toThrow(expect.objectContaining({ code }) as Error);
  });
});
