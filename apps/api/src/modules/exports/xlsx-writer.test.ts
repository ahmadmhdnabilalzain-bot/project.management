import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { ExportTable } from './export-table.js';
import { writeXlsx } from './xlsx-writer.js';

const table: ExportTable = {
  title: 'Requests for information',
  columns: [
    { header: 'Number', kind: 'token' },
    { header: 'Subject', kind: 'text' },
    { header: 'Due', kind: 'date' },
    { header: 'Days', kind: 'integer' },
  ],
  rows: [['HGR-RFI-0001', 'Slab level', '2026-12-30', 12]],
};

async function read(bytes: Uint8Array): Promise<ExcelJS.Worksheet> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.slice().buffer);
  const [sheet] = workbook.worksheets;
  if (sheet === undefined) throw new Error('no sheet');
  return sheet;
}
const textIn = (cell: ExcelJS.Cell): string => {
  if (typeof cell.value !== 'string') throw new Error('The cell holds no text.');
  return cell.value;
};
const subject = async (value: string): Promise<ExcelJS.Cell> =>
  (await read(await writeXlsx({ ...table, rows: [['A', value, null, null]] }, 'en'))).getCell('B2');

describe('xlsx writer', () => {
  it('writes the headers and typed cells', async () => {
    const sheet = await read(await writeXlsx(table, 'en'));

    expect(sheet.getRow(1).values).toEqual([undefined, 'Number', 'Subject', 'Due', 'Days']);
    expect(sheet.getCell('A2').value).toBe('HGR-RFI-0001');
    expect(sheet.getCell('C2').value).toEqual(new Date('2026-12-30T00:00:00Z'));
    expect(sheet.getCell('C2').numFmt).toBe('dd mmm yyyy');
    expect(sheet.getCell('D2').value).toBe(12);
    expect(sheet.views[0]).toMatchObject({ rightToLeft: false, state: 'frozen', ySplit: 1 });
  });

  it('opens right to left in Arabic', async () => {
    const sheet = await read(await writeXlsx(table, 'ar'));

    expect(sheet.views[0]).toMatchObject({ rightToLeft: true });
  });

  it.each([
    '=1+1',
    '+971 4 000 0000',
    '-2+3',
    '@SUM(A1:A2)',
    '\t=1',
    '\r=1',
    '\n=1',
    '  =1',
    '＝1+1',
    '＋1',
    '－1',
    '＠x',
    '=HYPERLINK("http://example.test","open")',
    "=cmd|' /C calc'!A0",
    // Behind marks nobody sees: a direction mark, an isolate, a zero-width space.
    '\u200f=1+1',
    '\u061c =1+1',
    ' \u2067@SUM(A1)',
    '\u200b+1',
  ])('stores %j as text, never as a formula', async (value) => {
    const cell = await subject(value);

    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(textIn(cell).startsWith("'")).toBe(true);
    expect(cell.numFmt).toBe('@');
  });

  it('leaves ordinary text alone, in both scripts', async () => {
    expect((await subject('Level -2 slab = 200 mm')).value).toBe('Level -2 slab = 200 mm');
    expect((await subject('منسوب البلاطة')).value).toBe('منسوب البلاطة');
  });

  it('guards a header and a token as it guards text', async () => {
    const sheet = await read(
      await writeXlsx(
        {
          ...table,
          columns: [{ header: '=A', kind: 'token' }],
          rows: [['=B']],
        },
        'en',
      ),
    );

    expect(sheet.getCell('A1').value).toBe("'=A");
    expect(sheet.getCell('A2').value).toBe("'=B");
  });

  it('drops characters that a sheet cannot hold and cuts a value at the cell limit', async () => {
    expect((await subject('a\u0000b\u0008c\ud800')).value).toBe('abc�');
    expect(textIn(await subject('x'.repeat(40_000)))).toHaveLength(32_767);
  });

  it('names the sheet after the title without the characters a sheet name refuses', async () => {
    const sheet = await read(
      await writeXlsx({ ...table, title: "'A/B: [c]*? \\ and a very long title indeed'" }, 'en'),
    );

    expect(sheet.name).toBe('A B c and a very long title ind');
  });
});
