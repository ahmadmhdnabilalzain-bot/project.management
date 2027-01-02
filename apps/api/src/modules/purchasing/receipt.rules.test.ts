import { describe, expect, it } from 'vitest';
import { arrived, quantityText, receiptProgress, receiptRefusal } from './receipt.rules.js';

const line = (receivedQty: number | null, state: 'received' | 'accepted' | 'quarantined') => ({
  receivedQty,
  state,
});

describe('what arrived against an order line', () => {
  it('adds thousandths without drift and leaves refused goods out', () => {
    const lines = [line(0.1, 'received'), line(0.2, 'accepted'), line(5, 'quarantined')];
    expect(arrived(lines)).toEqual({ received: 300, accepted: 200 });
    expect(quantityText(300)).toBe('0.300');
  });

  it('is none, part or full', () => {
    const of = (...received: number[]) =>
      receiptProgress(received.map((value) => ({ quantity: '4.000', received: value })));
    expect([of(0, 0), of(4000, 0), of(4000, 3999), of(4000, 4001)]).toEqual([
      'none',
      'part',
      'part',
      'full',
    ]);
  });

  it('takes a received delivery line in the same unit only', () => {
    const delivered = { receivedQty: 2, state: 'received' as const, uom: ' T ' };
    expect(receiptRefusal(delivered, 't')).toBeNull();
    expect(receiptRefusal(delivered, 'kg')).toBe('receiptUnit');
    expect(receiptRefusal({ ...delivered, receivedQty: null }, 't')).toBe('receiptNotArrived');
    expect(receiptRefusal({ ...delivered, state: 'quarantined' }, 't')).toBe('receiptNotArrived');
  });
});
