/**
 * A bill of quantities from the rows of a sheet. Quantities and rates have separate parsers with
 * separate result types, so that a caller that may not see prices cannot be handed one (L-062).
 */
import { findColumns, type BoqColumn, type ColumnMapping } from './columns.js';
import { formatDecimal, MAX_MINOR, MONEY_SCALE, parseDecimal, QUANTITY_SCALE } from './decimal.js';
import type { SheetRow } from './read.js';
import { normaliseUnit } from './units.js';

export const MAX_ITEM_NO = 40;
export const MAX_DESCRIPTION = 2000;
export const MAX_UNIT = 20;
export const MAX_SECTION_DEPTH = 5;
const MAX_FAULTS = 200;

export type BoqFaultCode =
  | 'HEADINGS_NOT_FOUND'
  | 'NO_ITEMS'
  | 'ITEM_NO_MISSING'
  | 'ITEM_NO_TWICE'
  | 'DESCRIPTION_MISSING'
  | 'UNIT_MISSING'
  | 'QUANTITY_MISSING'
  | 'QUANTITY_INVALID'
  | 'RATE_INVALID'
  | 'TOO_LONG';

/** Names the place of a fault, never what the cell holds. */
export interface BoqFault {
  readonly row: number;
  readonly column: BoqColumn | 'description' | null;
  readonly code: BoqFaultCode;
}

export type BoqResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly faults: readonly BoqFault[] };

export type BoqItemKind = 'measured' | 'provisional' | 'lump_sum';

export interface BoqSection {
  /** The row of the file that names it. */
  readonly row: number;
  /** Its place in the list, which items and sub-sections refer to. */
  readonly key: number;
  readonly parent: number | null;
  readonly code: string;
  readonly title: string;
}

export interface BoqQuantityItem {
  readonly row: number;
  readonly section: number | null;
  readonly itemNo: string;
  readonly descriptionEn: string;
  readonly descriptionAr: string;
  readonly unit: string;
  /** Exact decimal with at most four places. */
  readonly quantity: string;
  readonly kind: BoqItemKind;
}

export interface BoqQuantities {
  readonly sections: readonly BoqSection[];
  readonly items: readonly BoqQuantityItem[];
}

/** A rate per unit, or one sum for the line, in minor units. Never both. */
export type BoqRate = { readonly row: number; readonly itemNo: string } & (
  { readonly rateMinor: bigint } | { readonly lumpSumMinor: bigint }
);

const LUMP_SUM = /^(l\.?\s?s\.?|lump ?sum|sum|مقطوعية|مقطوع)$/i;
/** A sum with a quantity of one or none; with another quantity it counts items. */
const ITEM = /^item$/i;
const PROVISIONAL = /^(p\.?\s?s\.?|prov(isional)? ?sum|مبلغ احتياطي)$/i;
const TOTAL_ROW = /^(total|sub-?total|carried|brought|الإجمالي|المجموع|إجمالي)/i;

const cellOf = (row: SheetRow, index: number | undefined): string =>
  index === undefined ? '' : (row.cells[index] ?? '').trim();

interface Line {
  readonly row: number;
  readonly itemNo: string;
  readonly descriptionEn: string;
  readonly descriptionAr: string;
  readonly unit: string;
  readonly quantity: string;
  readonly rate: string;
  readonly amount: string;
}

function lines(rows: readonly SheetRow[], mapping: ColumnMapping): Line[] {
  return rows
    .filter((row) => row.line > mapping.headerRow)
    .map((row) => ({
      row: row.line,
      itemNo: cellOf(row, mapping.itemNo),
      descriptionEn: cellOf(row, mapping.descriptionEn),
      descriptionAr: cellOf(row, mapping.descriptionAr),
      unit: cellOf(row, mapping.unit),
      quantity: cellOf(row, mapping.quantity),
      rate: cellOf(row, mapping.rate),
      amount: cellOf(row, mapping.amount),
    }));
}

const isEmpty = (line: Line) =>
  [line.itemNo, line.descriptionEn, line.descriptionAr, line.unit, line.quantity].every(
    (cell) => cell === '',
  );

const isHeading = (line: Line) => line.unit === '' && line.quantity === '';

const isTotal = (line: Line) =>
  line.unit === '' && TOTAL_ROW.test(line.descriptionEn || line.descriptionAr);

/** Sections nest by the dots of their code; one without a code sits under the last coded one. */
class Sections {
  readonly found: BoqSection[] = [];
  private open: { key: number; level: number }[] = [];
  private codedLevel = 0;

  add(row: number, code: string, title: string): void {
    if (code !== '') this.codedLevel = code.split('.').filter(Boolean).length;
    const wanted = code === '' ? this.codedLevel + 1 : this.codedLevel;
    const level = Math.min(wanted, MAX_SECTION_DEPTH);
    this.open = this.open.filter((section) => section.level < level);
    const key = this.found.length;
    this.found.push({ row, key, parent: this.open.at(-1)?.key ?? null, code, title });
    this.open.push({ key, level });
  }

  get current(): number | null {
    return this.open.at(-1)?.key ?? null;
  }
}

const ONE = 10n ** BigInt(QUANTITY_SCALE);

/**
 * The kind of a line, from its unit and quantity; `undefined` when a sum has a quantity other than
 * one. `quantity` is `undefined` when the file has no such column.
 */
function kindOf(unit: string, quantity: string | undefined): BoqItemKind | undefined {
  const one = !quantity || parseDecimal(quantity, QUANTITY_SCALE) === ONE;
  if (PROVISIONAL.test(unit)) return one ? 'provisional' : undefined;
  if (LUMP_SUM.test(unit)) return one ? 'lump_sum' : undefined;
  // How many items a total covers is unknown without a quantity column.
  return ITEM.test(unit) && one && quantity !== undefined ? 'lump_sum' : 'measured';
}

type Problem = Omit<BoqFault, 'row'>;

function itemProblem(line: Line, seen: ReadonlySet<string>): Problem | undefined {
  if (line.itemNo === '') return { column: 'itemNo', code: 'ITEM_NO_MISSING' };
  if (line.itemNo.length > MAX_ITEM_NO) return { column: 'itemNo', code: 'TOO_LONG' };
  if (seen.has(line.itemNo)) return { column: 'itemNo', code: 'ITEM_NO_TWICE' };
  const { descriptionEn, descriptionAr } = line;
  if (descriptionEn === '' && descriptionAr === '') {
    return { column: 'description', code: 'DESCRIPTION_MISSING' };
  }
  if (Math.max(descriptionEn.length, descriptionAr.length) > MAX_DESCRIPTION) {
    return { column: 'description', code: 'TOO_LONG' };
  }
  if (line.unit === '') return { column: 'unit', code: 'UNIT_MISSING' };
  if (line.unit.length > MAX_UNIT) return { column: 'unit', code: 'TOO_LONG' };
  return undefined;
}

function headingsNotFound(): BoqResult<never> {
  return { ok: false, faults: [{ row: 1, column: null, code: 'HEADINGS_NOT_FOUND' }] };
}

function result<T>(faults: BoqFault[], count: number, value: T): BoqResult<T> {
  if (faults.length > 0) return { ok: false, faults: faults.slice(0, MAX_FAULTS) };
  if (count === 0) return { ok: false, faults: [{ row: 1, column: null, code: 'NO_ITEMS' }] };
  return { ok: true, value };
}

export function parseBoqQuantities(
  rows: readonly SheetRow[],
  mapping = findColumns(rows, ['itemNo', 'unit', 'quantity']),
): BoqResult<BoqQuantities> {
  if (mapping === undefined) return headingsNotFound();
  const sections = new Sections();
  const items: BoqQuantityItem[] = [];
  const faults: BoqFault[] = [];
  const seen = new Set<string>();
  for (const line of lines(rows, mapping)) {
    if (isEmpty(line) || isTotal(line)) continue;
    if (isHeading(line)) {
      const title = line.descriptionEn || line.descriptionAr;
      if (title.length > MAX_DESCRIPTION) {
        faults.push({ row: line.row, column: 'description', code: 'TOO_LONG' });
      } else if (title !== '') sections.add(line.row, line.itemNo.slice(0, MAX_ITEM_NO), title);
      continue;
    }
    const problem = itemProblem(line, seen);
    seen.add(line.itemNo);
    if (problem !== undefined) {
      faults.push({ row: line.row, ...problem });
      continue;
    }
    const kind = kindOf(line.unit, line.quantity);
    if (kind === undefined) {
      faults.push({ row: line.row, column: 'quantity', code: 'QUANTITY_INVALID' });
      continue;
    }
    const typed = line.quantity === '' && kind !== 'measured' ? '1' : line.quantity;
    const quantity = parseDecimal(typed, QUANTITY_SCALE);
    if (quantity === undefined) {
      const code = typed === '' ? 'QUANTITY_MISSING' : 'QUANTITY_INVALID';
      faults.push({ row: line.row, column: 'quantity', code });
      continue;
    }
    items.push({
      row: line.row,
      section: sections.current,
      itemNo: line.itemNo,
      descriptionEn: line.descriptionEn,
      descriptionAr: line.descriptionAr,
      unit: normaliseUnit(line.unit),
      quantity: formatDecimal(quantity, QUANTITY_SCALE),
      kind,
    });
  }
  return result(faults, items.length, { sections: sections.found, items });
}

type Priced =
  | { readonly price: { rateMinor: bigint } | { lumpSumMinor: bigint } }
  | { readonly problem: Problem }
  | undefined;

const minorOf = (typed: string): bigint | undefined => {
  const value = parseDecimal(typed, MONEY_SCALE);
  return value === undefined || value > MAX_MINOR ? undefined : value;
};

const RATE_INVALID = { problem: { column: 'rate', code: 'RATE_INVALID' } } as const;

/** What a line is priced at, if at all. The amount of a measured line is a total, never its rate. */
function priceOf(line: Line, quantity: string | undefined): Priced {
  const kind = kindOf(line.unit, quantity);
  const typed = kind === 'measured' ? [line.rate] : [line.rate, line.amount];
  const [first, ...others] = typed.filter((cell) => cell !== '');
  if (first === undefined) return undefined;
  if (kind === undefined) return { problem: { column: 'quantity', code: 'QUANTITY_INVALID' } };
  const value = minorOf(first);
  if (value === undefined || others.some((other) => minorOf(other) !== value)) return RATE_INVALID;
  return { price: kind === 'measured' ? { rateMinor: value } : { lumpSumMinor: value } };
}

export function parseBoqRates(
  rows: readonly SheetRow[],
  mapping = findColumns(rows, ['itemNo', 'rate']),
): BoqResult<readonly BoqRate[]> {
  if (mapping === undefined) return headingsNotFound();
  const rates: BoqRate[] = [];
  const faults: BoqFault[] = [];
  const seen = new Set<string>();
  for (const line of lines(rows, mapping)) {
    // A row with no item number is a heading or a total.
    if (line.itemNo === '') continue;
    const priced = priceOf(line, mapping.quantity === undefined ? undefined : line.quantity);
    if (priced === undefined) continue;
    if (seen.has(line.itemNo)) {
      faults.push({ row: line.row, column: 'itemNo', code: 'ITEM_NO_TWICE' });
      continue;
    }
    seen.add(line.itemNo);
    if ('problem' in priced) faults.push({ row: line.row, ...priced.problem });
    else rates.push({ row: line.row, itemNo: line.itemNo, ...priced.price });
  }
  return result(faults, rates.length, rates);
}
