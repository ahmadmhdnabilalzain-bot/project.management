/** The price comparison of opened bids (design tender.md 4.8). Pure: what is read is given. */
import { lineAmountMinor } from '../bidding/bid-rules.js';

export interface ComparedBid {
  readonly bidId: string;
  readonly serialNo: number;
  readonly totalMinor: bigint;
}

export interface ComparedLine {
  readonly itemId: string;
  readonly quantity: string;
}

export interface Rate {
  readonly bidId: string;
  readonly itemId: string;
  /** Null where the bidder gave a reason instead of a price. */
  readonly unitRateMinor: bigint | null;
  readonly unpricedReason: string | null;
}

/** `missing`: the bid says nothing of the line. `unpriced`: it says why there is no price. */
export type OfferFlag = 'missing' | 'unpriced';

const lowestOf = (values: readonly bigint[]): bigint | null =>
  values.reduce<bigint | null>(
    (lowest, value) => (lowest === null || value < lowest ? value : lowest),
    null,
  );

/** Every bid's offer for one line, in the order the bids were given, with the lowest rate. */
export function compareLine(
  line: ComparedLine,
  bids: readonly ComparedBid[],
  rates: readonly Rate[],
) {
  const ofLine = new Map(
    rates.filter((rate) => rate.itemId === line.itemId).map((rate) => [rate.bidId, rate]),
  );
  const lowest = lowestOf(
    [...ofLine.values()].flatMap((rate) =>
      rate.unitRateMinor === null ? [] : [rate.unitRateMinor],
    ),
  );
  return {
    lowestRateMinor: lowest?.toString() ?? null,
    offers: bids.map(({ bidId }) => {
      const rate = ofLine.get(bidId);
      const unit = rate?.unitRateMinor ?? null;
      const flags: OfferFlag[] =
        rate === undefined ? ['missing'] : unit === null ? ['unpriced'] : [];
      return {
        bidId,
        unitRateMinor: unit?.toString() ?? null,
        amountMinor:
          unit === null ? null : lineAmountMinor(line.quantity, unit.toString()).toString(),
        aboveLowestMinor: unit === null || lowest === null ? null : (unit - lowest).toString(),
        unpricedReason: rate?.unpricedReason ?? null,
        flags,
      };
    }),
  };
}

/** The total as the bid stated it, with every adjustment added. The stated total stays as it is. */
export const normalisedTotal = (
  totalMinor: bigint,
  adjustments: readonly { readonly amountMinor: bigint }[],
): bigint => adjustments.reduce((total, { amountMinor }) => total + amountMinor, totalMinor);

/**
 * Rank by total, lowest first; equal totals share a rank. A tender that announced a weighted
 * method is not ranked here: it needs the technical scores, and no method it did not announce
 * is applied.
 */
export function rankBids(method: 'lowest_compliant' | 'weighted', bids: readonly ComparedBid[]) {
  const lowest = lowestOf(bids.map((bid) => bid.totalMinor));
  const totals = bids.map((bid) => bid.totalMinor);
  return bids.map((bid) => ({
    bidId: bid.bidId,
    rank:
      method === 'lowest_compliant'
        ? 1 + totals.filter((total) => total < bid.totalMinor).length
        : null,
    aboveLowestMinor: (bid.totalMinor - (lowest ?? bid.totalMinor)).toString(),
  }));
}
