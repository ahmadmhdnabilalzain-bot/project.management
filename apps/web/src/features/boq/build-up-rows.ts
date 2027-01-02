/** The build-up as it is typed, and what of it the server accepts. */
import {
  BOQ_COMPONENTS_WITH_UPLIFT,
  BOQ_CURRENCY,
  boqComponentSchema,
  type BoqComponent,
  type BoqComponentKind,
} from '@pm/contracts';
import { amountText, parseAmount } from '../contracts/money';

export interface Row {
  readonly key: string;
  readonly kind: BoqComponentKind;
  readonly name: string;
  readonly unit: string;
  readonly quantity: string;
  readonly cost: string;
  readonly uplift: string;
}
export type RowFault = 'name' | 'unit' | 'quantity' | 'cost' | 'uplift';

export const emptyRow = (key: string): Row => ({
  key,
  kind: 'material',
  name: '',
  unit: '',
  quantity: '',
  cost: '',
  uplift: '',
});

/** A percentage with two decimals is a whole number of basis points, as money is of fils. */
const percentText = (basisPoints: number) =>
  basisPoints === 0 ? '' : amountText(basisPoints, BOQ_CURRENCY).replace(/\.?0+$/, '');

export const rowOf = (part: BoqComponent, key: string): Row => ({
  key,
  kind: part.kind,
  name: part.name,
  unit: part.unit,
  quantity: part.quantity,
  cost: amountText(part.unitCostMinor, BOQ_CURRENCY),
  uplift: percentText(part.upliftBp),
});

export const hasUplift = (kind: BoqComponentKind) => BOQ_COMPONENTS_WITH_UPLIFT.includes(kind);

/** Arabic-Indic digits and the Arabic decimal sign, read as the ones the server takes. */
const western = (text: string) =>
  text
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replaceAll('٫', '.');

export function readRow(row: Row): { part: BoqComponent } | { faults: readonly RowFault[] } {
  const cost = parseAmount(row.cost, BOQ_CURRENCY);
  const uplift =
    hasUplift(row.kind) && row.uplift.trim() !== '' ? parseAmount(row.uplift, BOQ_CURRENCY) : 0;
  const read = boqComponentSchema.safeParse({
    kind: row.kind,
    name: row.name,
    unit: row.unit,
    quantity: western(row.quantity),
    unitCostMinor: cost ?? -1,
    upliftBp: uplift ?? -1,
  });
  if (read.success) return { part: read.data };
  const named = { unitCostMinor: 'cost', upliftBp: 'uplift' } as const;
  const faults = read.error.issues.map((issue) => {
    const field = String(issue.path[0]);
    return field === 'unitCostMinor' || field === 'upliftBp' ? named[field] : (field as RowFault);
  });
  return { faults };
}
