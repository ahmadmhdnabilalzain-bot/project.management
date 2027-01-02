import type { ExportLocale } from '@pm/contracts';
import ExcelJS from 'exceljs';
import type { ExportCell, ExportColumnKind, ExportTable } from './export-table.js';

const MAX_CELL_LENGTH = 32_767;
const MAX_SHEET_NAME = 31;
const DATE_FORMAT = 'dd mmm yyyy';
const PERCENT_FORMAT = '0.00%';
const BASIS_POINTS = 10_000;
const TEXT_FORMAT = '@';
/** In characters of the default font. */
const WIDTHS: Readonly<Record<ExportColumnKind, number>> = {
  text: 48,
  token: 24,
  date: 14,
  integer: 10,
  percent: 12,
};

// What a spreadsheet may run as a formula: a leading sign, plain or full-width, also behind white
// space and marks nobody sees (direction marks, zero width), which some programs strip. The
// apostrophe makes the program read the cell as text.
const FORMULA_START = /^(?:[\t\r\n]|[\s\p{Cf}]*[=+\-@＝＋－＠])/u;
// Not allowed in the XML of a workbook; one of them would make the file unreadable.
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu;

function textOf(value: string): string {
  const printable = value.toWellFormed().replace(NOT_XML, '');
  const guarded = FORMULA_START.test(printable) ? `'${printable}` : printable;
  return guarded.slice(0, MAX_CELL_LENGTH);
}

function fill(cell: ExcelJS.Cell, value: ExportCell, kind: ExportColumnKind): void {
  if (value === null) return;
  if (kind === 'date') {
    cell.value = new Date(`${String(value)}T00:00:00Z`);
    cell.numFmt = DATE_FORMAT;
  } else if (kind === 'integer') {
    cell.value = Number(value);
  } else if (kind === 'percent') {
    cell.value = Number(value) / BASIS_POINTS;
    cell.numFmt = PERCENT_FORMAT;
  } else {
    // A string value is never a formula in the file; the format and the guard keep it so on edit.
    cell.value = textOf(String(value));
    cell.numFmt = TEXT_FORMAT;
  }
}

const sheetNameOf = (title: string): string =>
  title
    .replace(/[*?:/\\[\]]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/^[' ]+|[' ]+$/gu, '')
    .slice(0, MAX_SHEET_NAME)
    .trim() || 'Export';

function writeSheet(workbook: ExcelJS.Workbook, table: ExportTable, locale: ExportLocale): void {
  const notes = table.notes ?? [];
  const headerAt = notes.length + 1;
  const sheet = workbook.addWorksheet(sheetNameOf(table.title), {
    views: [{ state: 'frozen', ySplit: headerAt, rightToLeft: locale === 'ar' }],
  });
  sheet.columns = table.columns.map(({ kind }) => ({ width: WIDTHS[kind] }));
  notes.forEach((note, index) => {
    fill(sheet.getRow(index + 1).getCell(1), note, 'text');
  });

  const header = sheet.getRow(headerAt);
  table.columns.forEach((column, index) => {
    fill(header.getCell(index + 1), column.header, 'text');
  });
  header.font = { bold: true };

  table.rows.forEach((row, rowIndex) => {
    const target = sheet.getRow(headerAt + 1 + rowIndex);
    table.columns.forEach((column, index) => {
      fill(target.getCell(index + 1), row[index] ?? null, column.kind);
    });
  });
}

export async function writeXlsx(table: ExportTable, locale: ExportLocale): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  for (const sheet of [table, ...(table.more ?? [])]) writeSheet(workbook, sheet, locale);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
