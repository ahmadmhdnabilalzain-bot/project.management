import { totalMinor, type BillLine } from '../bidding/bid-rules.js';
import type { BidContent, CommercialEnvelope, TechnicalEnvelope } from '../bidding/bid.contract.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { BOND_STATUSES } from '../../../platform/database/schema/index.js';

/** What of a tender the opening record is worked out from. */
export interface OpeningBasis {
  readonly bidDeadline: Date | null;
  readonly bidSecurityRequired: boolean;
  readonly bidSecurityValidityDays: number | null;
  readonly bill: readonly BillLine[];
}

/** One bid as decrypted. A technical opening has no commercial side. */
export interface DecryptedBid {
  readonly bidId: string;
  readonly technical: TechnicalEnvelope;
  readonly commercial?: CommercialEnvelope;
}

const DAY_MS = 86_400_000;

export function bondStatus(
  basis: OpeningBasis,
  security: CommercialEnvelope['bidSecurity'],
): (typeof BOND_STATUSES)[number] {
  if (!basis.bidSecurityRequired) return 'not_required';
  if (security === undefined) return 'missing';
  const { bidDeadline, bidSecurityValidityDays } = basis;
  if (bidDeadline === null) return 'valid';
  const until = new Date(bidDeadline.getTime() + (bidSecurityValidityDays ?? 0) * DAY_MS);
  // Calendar days of the UAE: the bond runs to the end of the day it names.
  return security.validUntil >= dubaiDateOf(until) ? 'valid' : 'expired';
}

/** The row of one bid as `write_opened_rows` takes it. */
export function openedBid(bid: DecryptedBid, basis: OpeningBasis) {
  const { technical, commercial } = bid;
  const base = { bidId: bid.bidId, ...technical };
  if (commercial === undefined) {
    // The money side stays sealed, so the record says nothing about it.
    return { ...base, bondStatus: 'not_required', unpricedItemCount: 0, reservationCount: 0 };
  }
  const content: BidContent = { technical, commercial };
  const priced = new Set(
    commercial.lines.filter((line) => line.unitRateMinor !== undefined).map((line) => line.itemId),
  );
  return {
    ...base,
    qualifications: commercial.qualifications,
    lines: commercial.lines,
    security: commercial.bidSecurity ?? null,
    totalMinor: totalMinor(content, basis.bill),
    bondStatus: bondStatus(basis, commercial.bidSecurity),
    unpricedItemCount: basis.bill.filter((line) => !priced.has(line.id)).length,
    // A bid cannot yet mark a qualification as a reservation, so each one counts.
    reservationCount: commercial.qualifications.length,
  };
}
