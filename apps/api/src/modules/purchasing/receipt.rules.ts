/** What arrived against an order, from the delivery log's lines (PU-7). Pure. */
import type { DeliveredLine } from '../../platform/delivery-lines/delivery-lines.js';
import type { ReceiptProgress } from './vocabulary.js';

/** Goods refused at inspection, sent back or struck out never count. */
const NOT_KEPT = new Set<DeliveredLine['state']>([
  'quarantined',
  'returned',
  'scrapped',
  'cancelled',
]);

/** The database keeps three decimals; whole thousandths add without drift. */
const thousandths = (value: number): number => Math.round(value * 1000);

export interface Arrived {
  /** On site and not refused. */
  readonly received: number;
  /** Of that, what the inspection accepted: the quantity a supplier's invoice is matched to. */
  readonly accepted: number;
}

/** In thousandths. */
export function arrived(lines: readonly Pick<DeliveredLine, 'receivedQty' | 'state'>[]): Arrived {
  const sum = (counted: typeof lines) =>
    counted.reduce((total, line) => total + thousandths(line.receivedQty ?? 0), 0);
  return {
    received: sum(lines.filter((line) => !NOT_KEPT.has(line.state))),
    accepted: sum(lines.filter((line) => line.state === 'accepted')),
  };
}

export function receiptProgress(
  lines: readonly { readonly quantity: string; readonly received: number }[],
): ReceiptProgress {
  if (lines.every((line) => line.received === 0)) return 'none';
  return lines.every((line) => line.received >= thousandths(Number(line.quantity)))
    ? 'full'
    : 'part';
}

export const quantityText = (inThousandths: number): string => (inThousandths / 1000).toFixed(3);

export type ReceiptRefusal = 'receiptNotArrived' | 'receiptUnit';

/** Why a delivery line cannot count against an order line, or null. */
export function receiptRefusal(
  delivered: Pick<DeliveredLine, 'receivedQty' | 'state' | 'uom'>,
  orderedUnit: string,
): ReceiptRefusal | null {
  if (delivered.receivedQty === null || NOT_KEPT.has(delivered.state)) return 'receiptNotArrived';
  const same = (unit: string) => unit.trim().toLowerCase();
  return same(delivered.uom) === same(orderedUnit) ? null : 'receiptUnit';
}
