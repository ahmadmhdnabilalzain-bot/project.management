import { and, asc, eq, ne } from 'drizzle-orm';
import {
  bidBoqLines,
  bidQualifications,
  organisations,
  tenderOpeningEntries,
  tenderOpeningEntriesCommercial,
  tenderParty,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { MAX_BOQ_ITEMS } from '../package/package.contract.js';
import { PackageRepository } from '../package/package.repository.js';

/**
 * What the opening wrote, for the comparison. Row security gives the money tables to the price
 * side of the tender only, whatever is asked here.
 */
export class ComparisonRepository {
  constructor(private readonly packages = new PackageRepository()) {}

  bill(tx: TenantTransaction, tenderId: string) {
    return this.packages.boqItems(tx, tenderId, { limit: MAX_BOQ_ITEMS });
  }

  /** Whether the company holds a role on the tender that reads prices. */
  async isPriceSide(tx: TenantTransaction, tenderId: string, participantId: string) {
    const rows = await tx
      .select({ role: tenderParty.role })
      .from(tenderParty)
      .where(
        and(
          eq(tenderParty.tenderId, tenderId),
          eq(tenderParty.participantId, participantId),
          ne(tenderParty.role, 'evaluator'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** In the order of receipt. */
  bids(tx: TenantTransaction, tenderId: string) {
    return tx
      .select({
        bidId: tenderOpeningEntries.bidId,
        serialNo: tenderOpeningEntries.serialNo,
        receivedAt: tenderOpeningEntries.receivedAt,
        bondStatus: tenderOpeningEntries.bondStatus,
        unpricedItemCount: tenderOpeningEntries.unpricedItemCount,
        orgId: tenderOpeningEntries.bidderOrgId,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        totalMinor: tenderOpeningEntriesCommercial.totalMinor,
        currency: tenderOpeningEntriesCommercial.currency,
      })
      .from(tenderOpeningEntries)
      .innerJoin(
        tenderOpeningEntriesCommercial,
        eq(tenderOpeningEntriesCommercial.bidId, tenderOpeningEntries.bidId),
      )
      .innerJoin(organisations, eq(organisations.id, tenderOpeningEntries.bidderOrgId))
      .where(eq(tenderOpeningEntries.tenderId, tenderId))
      .orderBy(asc(tenderOpeningEntries.serialNo));
  }

  rates(tx: TenantTransaction, tenderId: string) {
    return tx
      .select({
        bidId: bidBoqLines.bidId,
        itemId: bidBoqLines.itemId,
        unitRateMinor: bidBoqLines.unitRateMinor,
        unpricedReason: bidBoqLines.unpricedReason,
      })
      .from(bidBoqLines)
      .where(eq(bidBoqLines.tenderId, tenderId));
  }

  qualifications(tx: TenantTransaction, tenderId: string) {
    return tx
      .select({ bidId: bidQualifications.bidId, body: bidQualifications.body })
      .from(bidQualifications)
      .where(eq(bidQualifications.tenderId, tenderId))
      .orderBy(asc(bidQualifications.bidId), asc(bidQualifications.position));
  }
}
