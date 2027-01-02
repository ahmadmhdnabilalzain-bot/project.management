import { and, eq, max, sql } from 'drizzle-orm';
import { bidEnvelopes, bids } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SealedEnvelope } from './bid-seal.js';

export interface OwnBid {
  readonly id: string;
  readonly ref: string | null;
  readonly status: (typeof bids.$inferSelect)['status'];
  readonly submittedAt: Date | null;
  readonly receipt: string | null;
}

export type OwnEnvelope = typeof bidEnvelopes.$inferSelect;

export interface SealRow extends Record<string, unknown> {
  readonly outcome: 'sealed' | 'late' | 'not_eligible' | 'stale';
  readonly bidStatus: OwnBid['status'] | null;
  readonly ref: string | null;
  readonly receipt: string | null;
  readonly submittedAt: string | Date | null;
}

export interface WithdrawRow extends Record<string, unknown> {
  readonly outcome: 'withdrawn' | 'late' | 'not_submitted';
  readonly bidId: string | null;
  readonly ref: string | null;
  readonly withdrawnAt: string | Date | null;
}

export interface SealCommand {
  readonly action: 'save_draft' | 'submit';
  readonly bidId: string;
  readonly versionNo: number;
  readonly issueNo: number;
  readonly technical: SealedEnvelope;
  readonly commercial: SealedEnvelope;
}

/**
 * A company's own bid. Every method runs under `withBidderScope`, where row security shows the
 * company its own rows only, and the two writes are the database's sealing functions.
 */
export class BidRepository {
  async own(tx: TenantTransaction, tenderId: string): Promise<OwnBid | undefined> {
    const [row] = await tx
      .select({
        id: bids.id,
        ref: bids.ref,
        status: bids.status,
        submittedAt: bids.submittedAt,
        receipt: bids.envelopeReceiptSha256,
      })
      .from(bids)
      .where(eq(bids.tenderId, tenderId));
    return row;
  }

  /** The two envelopes of the newest version. Older versions' content is not loaded. */
  async latestEnvelopes(tx: TenantTransaction, bidId: string): Promise<readonly OwnEnvelope[]> {
    const newest = tx
      .select({ versionNo: max(bidEnvelopes.versionNo) })
      .from(bidEnvelopes)
      .where(eq(bidEnvelopes.bidId, bidId));
    return tx
      .select()
      .from(bidEnvelopes)
      .where(and(eq(bidEnvelopes.bidId, bidId), eq(bidEnvelopes.versionNo, newest)));
  }

  /** The version that stands as the bid: the highest one that is submitted. */
  async submittedVersion(tx: TenantTransaction, bidId: string): Promise<number | null> {
    const [row] = await tx
      .select({ versionNo: max(bidEnvelopes.versionNo) })
      .from(bidEnvelopes)
      .where(and(eq(bidEnvelopes.bidId, bidId), eq(bidEnvelopes.state, 'submitted')));
    return row?.versionNo ?? null;
  }

  /** No row when the tender takes no bid from this company. */
  async seal(tx: TenantTransaction, command: SealCommand): Promise<SealRow | undefined> {
    const { technical, commercial } = command;
    const { rows } = await tx.execute<SealRow>(sql`
      select outcome, bid_status as "bidStatus", ref, receipt, submitted_at as "submittedAt"
        from seal_bid(${command.action}, ${command.bidId}, ${command.versionNo}, ${command.issueNo},
          ${technical.ciphertext}, ${technical.wrappedDek}, ${commercial.ciphertext},
          ${commercial.wrappedDek}, ${technical.wrappingKeyId})`);
    return rows[0];
  }

  async withdraw(tx: TenantTransaction): Promise<WithdrawRow | undefined> {
    const { rows } = await tx.execute<WithdrawRow>(sql`
      select outcome, bid_id as "bidId", ref, withdrawn_at as "withdrawnAt" from withdraw_bid()`);
    return rows[0];
  }
}
