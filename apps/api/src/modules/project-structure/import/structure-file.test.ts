import { describe, expect, it } from 'vitest';
import { CsvFault, readCsv } from './csv.js';
import { MAX_ROWS, readStructureFile } from './structure-file.js';

const HEADER = 'code,parent_code,name_en,name_ar,node_type,responsible_org';
const file = (...rows: string[]) => [HEADER, ...rows].join('\n');
const faultsOf = (text: string) =>
  readStructureFile(text).faults.map((fault) => `${String(fault.line)}: ${fault.message}`);

describe('readCsv', () => {
  it('reads quotes, doubled quotes, breaks inside a value, CRLF and a byte-order mark', () => {
    expect(readCsv('\uFEFFa,"b, ""c""\nd"\r\n\r\ne,\n')).toEqual([
      { line: 1, fields: ['a', 'b, "c"\nd'] },
      { line: 4, fields: ['e', ''] },
    ]);
  });

  it.each([
    ['a,"b', 'A quoted value is never closed.'],
    ['a,b"c', 'A quote starts in the middle of a value.'],
    ['a,"b"c', 'Text follows a closing quote.'],
  ])('refuses %j', (text, message) => {
    expect(() => readCsv(text)).toThrow(new CsvFault(1, message, 'badQuoting'));
  });
});

describe('readStructureFile', () => {
  it('reads both trees, upper-cases codes and keys a node by its codes from the top', () => {
    const { rows, faults } = readStructureFile(
      file('p1,,Plot,,plot,', 'b1,p1,Tower,البرج,building,', 'str,,Structure,,package,Build Co'),
    );

    expect(faults).toEqual([]);
    expect(rows.map((row) => [row.kind, row.key, row.parentKey, row.responsibleOrg])).toEqual([
      ['location', 'P1', '', null],
      ['location', 'P1/B1', 'P1', null],
      ['wbs', 'STR', '', 'Build Co'],
    ]);
    expect(rows[1]).toMatchObject({ line: 3, nameAr: 'البرج' });
  });

  it('lists every fault with its line and keeps the good rows apart', () => {
    const faults = faultsOf(
      file(
        'a_b,,One,,package,',
        'P1,,,,plot,',
        'X,,Root,,project,',
        'B1,,Tower,,building,Build Co',
        'S,,Structure,,package,',
        's,,Again,,package,',
        'T,,Short',
      ),
    );

    expect(faults).toEqual([
      expect.stringMatching(/^2: code:/),
      '3: name_en is required.',
      expect.stringMatching(/^4: node_type:/),
      '5: responsible_org is given for work packages and activities only.',
      '7: The same node as on line 6.',
      '8: 6 values are expected.',
    ]);
  });

  it('allows the same code in the two trees and under two parents', () => {
    const rows = ['A,,Area,,zone,', 'A,,Package,,package,', 'L1,A,Floor,,floor,'];

    expect(faultsOf(file(...rows, 'B,,Other,,zone,', 'L1,B,Floor,,floor,'))).toEqual([]);
  });

  it.each([
    ['', '1: The file is empty.'],
    ['code,parent_code,name_en,node_type,responsble_org', '1: Unknown column: responsble_org.'],
    ['code,name_en,node_type', '1: Missing column: parent_code.'],
    ['code,code,parent_code,name_en,node_type', '1: Column given twice: code.'],
  ])('refuses the header %j', (text, fault) => {
    expect(faultsOf(text)).toEqual([fault]);
  });

  it('refuses more rows than the limit', () => {
    const rows = Array.from({ length: MAX_ROWS + 1 }, (_, at) => `N${String(at)},,N,,package,`);

    expect(faultsOf(file(...rows))).toEqual([`1: More than ${String(MAX_ROWS)} rows.`]);
  });
});

describe('a CSV as Excel writes it where the decimal mark is a comma', () => {
  it('is read with semicolons', () => {
    const text = [HEADER.replaceAll(',', ';'), 'P1;;Plot, north;;plot;'].join('\r\n');

    const { rows, faults } = readStructureFile(text);

    expect(faults).toEqual([]);
    expect(rows).toMatchObject([{ key: 'P1', nameEn: 'Plot, north' }]);
  });

  it('keeps commas as the separator when the header has them', () => {
    expect(readStructureFile(file('P1,,Plot; north,,plot,')).rows[0]?.nameEn).toBe('Plot; north');
  });
});

describe("the template's example rows", () => {
  it('are left out, and counted', () => {
    const { rows, faults, exampleRows } = readStructureFile(
      file(
        'EX-P,,(Example) Plot,,plot,',
        'EX-B,EX-P,(example) Tower,,building,',
        'P1,,Plot,,plot,',
      ),
    );

    expect(faults).toEqual([]);
    expect(rows.map((row) => row.code)).toEqual(['P1']);
    expect(exampleRows).toBe(2);
  });
});
