import { and, asc, eq } from 'drizzle-orm';
import {
  bidTechnicalAnswers,
  bidTechnicalReleases,
  organisations,
  tenderOpeningEntries,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type NewRelease = typeof bidTechnicalReleases.$inferInsert;

/**
 * Row security gives the answers to the price side only; everyone on the tender reads the copy a
 * release made.
 */
export class TechnicalRepository {
  /** In the order of receipt. */
  list(tx: TenantTransaction, tenderId: string) {
    return tx
      .select({
        bidId: tenderOpeningEntries.bidId,
        serialNo: tenderOpeningEntries.serialNo,
        orgId: tenderOpeningEntries.bidderOrgId,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        priceFound: bidTechnicalReleases.priceFound,
        releasedAt: bidTechnicalReleases.releasedAt,
        answerBidId: bidTechnicalAnswers.bidId,
        methodStatement: bidTechnicalAnswers.methodStatement,
        keyPeople: bidTechnicalAnswers.keyPeople,
        durationDays: bidTechnicalAnswers.durationDays,
        passFail: bidTechnicalAnswers.passFail,
        released: {
          methodStatement: bidTechnicalReleases.methodStatement,
          keyPeople: bidTechnicalReleases.keyPeople,
          durationDays: bidTechnicalReleases.durationDays,
          passFail: bidTechnicalReleases.passFail,
        },
      })
      .from(tenderOpeningEntries)
      .innerJoin(organisations, eq(organisations.id, tenderOpeningEntries.bidderOrgId))
      .leftJoin(bidTechnicalReleases, eq(bidTechnicalReleases.bidId, tenderOpeningEntries.bidId))
      .leftJoin(bidTechnicalAnswers, eq(bidTechnicalAnswers.bidId, tenderOpeningEntries.bidId))
      .where(eq(tenderOpeningEntries.tenderId, tenderId))
      .orderBy(asc(tenderOpeningEntries.serialNo));
  }

  /** The bidder of an opened bid of this tender, and any decision already taken on it. */
  async find(tx: TenantTransaction, tenderId: string, bidId: string) {
    const [row] = await tx
      .select({
        orgId: tenderOpeningEntries.bidderOrgId,
        priceFound: bidTechnicalReleases.priceFound,
      })
      .from(tenderOpeningEntries)
      .leftJoin(bidTechnicalReleases, eq(bidTechnicalReleases.bidId, tenderOpeningEntries.bidId))
      .where(
        and(eq(tenderOpeningEntries.tenderId, tenderId), eq(tenderOpeningEntries.bidId, bidId)),
      );
    return row;
  }

  async release(tx: TenantTransaction, row: NewRelease): Promise<void> {
    await tx.insert(bidTechnicalReleases).values(row);
  }
}
