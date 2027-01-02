/** Where the columns of a bill are: found by their headings, or named by the caller. */
import type { SheetRow } from './read.js';

export type BoqColumn =
  'itemNo' | 'descriptionEn' | 'descriptionAr' | 'unit' | 'quantity' | 'rate' | 'amount';

export type ColumnMapping = { readonly headerRow: number } & Partial<Record<BoqColumn, number>>;

const HEADINGS: Record<BoqColumn, readonly string[]> = {
  itemNo: ['item', 'item no', 'item no.', 'no', 'no.', 'ref', 'ref.', 'البند', 'رقم البند', 'م'],
  descriptionEn: [
    'description',
    'description of works',
    'item description',
    'description (english)',
  ],
  descriptionAr: ['description (arabic)', 'الوصف', 'الوصف بالعربية', 'بيان الأعمال', 'وصف البند'],
  unit: ['unit', 'uom', 'الوحدة'],
  quantity: ['quantity', 'qty', 'qty.', 'الكمية'],
  rate: ['rate', 'unit rate', 'rate (aed)', 'unit price', 'سعر الوحدة', 'الفئة', 'السعر'],
  amount: ['amount', 'total', 'amount (aed)', 'الإجمالي', 'المبلغ'],
};

const SEARCHED_ROWS = 30;

function columnsOf(row: SheetRow): ColumnMapping {
  const found: Partial<Record<BoqColumn, number>> = {};
  row.cells.forEach((cell, index) => {
    const heading = cell.trim().replace(/\s+/g, ' ').toLowerCase();
    for (const [column, names] of Object.entries(HEADINGS) as [BoqColumn, readonly string[]][]) {
      if (names.includes(heading)) found[column] ??= index;
    }
  });
  return { headerRow: row.line, ...found };
}

/** The first of the opening rows that names every column the caller needs. */
export function findColumns(
  rows: readonly SheetRow[],
  needed: readonly BoqColumn[],
): ColumnMapping | undefined {
  return rows
    .slice(0, SEARCHED_ROWS)
    .map(columnsOf)
    .find(
      (mapping) =>
        needed.every((column) => mapping[column] !== undefined) &&
        (mapping.descriptionEn !== undefined || mapping.descriptionAr !== undefined),
    );
}
