import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { BidSeal } from '../bidding/bid-seal.js';
import { commercialEnvelopeSchema, technicalEnvelopeSchema } from '../bidding/bid.contract.js';
import { type DecryptedBid, openedBid } from './opening-rules.js';
import type { OpeningRepository, SealedRow, WriteOutcome } from './opening.repository.js';

export interface TenderSealDependencies {
  readonly repository: OpeningRepository;
  readonly seal: BidSeal;
  readonly audit: AuditWriter;
}

/**
 * The host side's only way to the content of a sealed bid (design `tender.md` 4.6). The database
 * gives out the ciphertext only when the opening may happen, and takes the rows only if what was
 * decrypted still stands. The decrypted content lives in memory for the length of this call.
 */
export class TenderSeal {
  constructor(private readonly deps: TenderSealDependencies) {}

  async open(
    tx: TenantTransaction,
    actorId: string,
    { tenderId, openingId }: { tenderId: string; openingId: string },
  ): Promise<WriteOutcome> {
    const sealed = await this.deps.repository.sealedEnvelopes(tx, tenderId, openingId);
    if (sealed.outcome !== 'ready') return sealed.outcome;
    const basis = await this.deps.repository.basis(tx, tenderId);
    const bids = await this.decrypt(tenderId, sealed.envelopes);
    const outcome = await this.deps.repository.write(tx, tenderId, openingId, {
      envelopes: sealed.envelopes.map(({ id, sha }) => ({ id, sha })),
      bids: bids.map((bid) => openedBid(bid, basis)),
    });
    if (outcome === 'opened') await this.record(tx, actorId, tenderId, sealed.envelopes);
    return outcome;
  }

  /** One envelope at a time, in the order of receipt the database gave them in. */
  private async decrypt(
    tenderId: string,
    envelopes: readonly SealedRow[],
  ): Promise<DecryptedBid[]> {
    const bids = new Map<string, Partial<DecryptedBid> & { bidId: string }>();
    for (const envelope of envelopes) {
      const { bidId, kind, versionNo, issueNo } = envelope;
      const content = await this.deps.seal.open(
        { tenderId, bidId, kind, versionNo, issueNo },
        envelope,
      );
      const bid = bids.get(bidId) ?? { bidId };
      bids.set(bidId, {
        ...bid,
        ...(kind === 'technical'
          ? { technical: technicalEnvelopeSchema.parse(content) }
          : { commercial: commercialEnvelopeSchema.parse(content) }),
      });
    }
    return [...bids.values()].map(({ technical, ...bid }) => {
      if (technical === undefined) throw new Error('A submitted bid has no technical envelope.');
      return { ...bid, technical };
    });
  }

  private async record(
    tx: TenantTransaction,
    actorId: string,
    tenderId: string,
    envelopes: readonly SealedRow[],
  ): Promise<void> {
    for (const { id, bidId, kind } of envelopes) {
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId,
        action: 'tender.envelope_opened',
        recordType: 'tender',
        recordId: tenderId,
        after: { envelopeId: id, bidId, kind },
      });
    }
  }
}
