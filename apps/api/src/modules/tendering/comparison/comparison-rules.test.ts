import { describe, expect, it } from 'vitest';
import { compareLine, normalisedTotal, rankBids } from './comparison-rules.js';

const bids = [
  { bidId: 'a', serialNo: 1, totalMinor: 900n },
  { bidId: 'b', serialNo: 2, totalMinor: 700n },
  { bidId: 'c', serialNo: 3, totalMinor: 700n },
];
const line = { itemId: 'wall', quantity: '2.5' };
const rate = (
  bidId: string,
  unitRateMinor: bigint | null,
  unpricedReason: string | null = null,
) => ({
  bidId,
  itemId: 'wall',
  unitRateMinor,
  unpricedReason,
});

describe('compareLine', () => {
  it('measures each offer from the lowest price, rounding each amount half up', () => {
    const compared = compareLine(line, bids, [rate('a', 101n), rate('b', 99n), rate('c', 99n)]);

    expect(compared.lowestRateMinor).toBe('99');
    expect(compared.offers.map((offer) => [offer.amountMinor, offer.aboveLowestMinor])).toEqual([
      ['253', '2'],
      ['248', '0'],
      ['248', '0'],
    ]);
  });

  it('tells a line a bid left out from a line it gave a reason for', () => {
    const compared = compareLine(line, bids, [rate('a', 100n), rate('b', null, 'By others')]);

    expect(compared.offers.map((offer) => [offer.flags, offer.unpricedReason])).toEqual([
      [[], null],
      [['unpriced'], 'By others'],
      [['missing'], null],
    ]);
  });

  it('has no lowest price when nobody priced the line', () => {
    const compared = compareLine(line, bids, [rate('a', null, 'Later')]);

    expect(compared.lowestRateMinor).toBeNull();
    expect(compared.offers[0]?.aboveLowestMinor).toBeNull();
  });

  it('ignores the rates of another line', () => {
    const other = { ...rate('a', 1n), itemId: 'roof' };

    expect(compareLine(line, bids, [other]).lowestRateMinor).toBeNull();
  });
});

describe('rankBids', () => {
  it('ranks by total, lowest first, equal totals sharing a rank', () => {
    expect(rankBids('lowest_compliant', bids)).toEqual([
      { bidId: 'a', rank: 3, aboveLowestMinor: '200' },
      { bidId: 'b', rank: 1, aboveLowestMinor: '0' },
      { bidId: 'c', rank: 1, aboveLowestMinor: '0' },
    ]);
  });

  it('gives no rank where the tender announced a weighted method', () => {
    expect(rankBids('weighted', bids).map((bid) => bid.rank)).toEqual([null, null, null]);
  });
});

describe('normalisedTotal', () => {
  it('adds every adjustment, taking away the negative ones', () => {
    expect(normalisedTotal(1000n, [{ amountMinor: 250n }, { amountMinor: -50n }])).toBe(1200n);
    expect(normalisedTotal(1000n, [])).toBe(1000n);
  });
});
