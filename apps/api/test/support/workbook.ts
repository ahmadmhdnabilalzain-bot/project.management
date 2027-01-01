/** The cells of an exported workbook as a person reads them, row by row. */
import ExcelJS from 'exceljs';

export async function rowsOf(bytes: Uint8Array): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.slice().buffer);
  const [sheet] = workbook.worksheets;
  if (sheet === undefined) throw new Error('The workbook has no sheet.');
  const rows: string[][] = [];
  sheet.eachRow((row) => {
    rows.push(
      Array.from({ length: sheet.columnCount }, (_, index) => row.getCell(index + 1).text),
    );
  });
  return rows;
}
