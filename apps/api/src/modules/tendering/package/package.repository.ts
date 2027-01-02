import { and, asc, eq, gt, sql } from 'drizzle-orm';
import {
  tenderBoqItems,
  tenderCriteria,
  tenderDraftItems,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { BoqItem, Criterion, NewBoqItem, NewCriterion } from './package.model.js';

/** Where a set of rows belongs. */
export interface TenderKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly tenderId: string;
}

/** The first issue of a package. Addenda write the later ones. */
const DRAFT_ISSUE = 0;

/**
 * The only code that reads or writes `tender_criteria` and `tender_boq_items`. Membership on the
 * tender is decided by the database; a set is replaced as a whole, never row by row.
 */
export class PackageRepository {
  async criteria(tx: TenantTransaction, tenderId: string): Promise<readonly Criterion[]> {
    return tx
      .select({
        id: tenderCriteria.id,
        kind: tenderCriteria.kind,
        labelEn: tenderCriteria.labelEn,
        labelAr: tenderCriteria.labelAr,
        maxScore: tenderCriteria.maxScore,
        weightPct: tenderCriteria.weightPct,
        isPassFail: tenderCriteria.isPassFail,
      })
      .from(tenderCriteria)
      .where(eq(tenderCriteria.tenderId, tenderId))
      .orderBy(asc(tenderCriteria.position));
  }

  async replaceCriteria(
    tx: TenantTransaction,
    key: TenderKey,
    rows: readonly NewCriterion[],
  ): Promise<void> {
    await tx.delete(tenderCriteria).where(eq(tenderCriteria.tenderId, key.tenderId));
    if (rows.length === 0) return;
    await tx
      .insert(tenderCriteria)
      .values(rows.map((row, position) => ({ ...row, ...key, position })));
  }

  async documents(tx: TenantTransaction, tenderId: string) {
    return tx
      .select({ id: tenderDraftItems.id, drawingRevisionId: tenderDraftItems.drawingRevisionId })
      .from(tenderDraftItems)
      .where(eq(tenderDraftItems.tenderId, tenderId))
      .orderBy(asc(tenderDraftItems.position));
  }

  async replaceDocuments(
    tx: TenantTransaction,
    key: TenderKey,
    rows: readonly { drawingRevisionId: string }[],
  ): Promise<void> {
    await tx.delete(tenderDraftItems).where(eq(tenderDraftItems.tenderId, key.tenderId));
    if (rows.length === 0) return;
    await tx
      .insert(tenderDraftItems)
      .values(rows.map((row, position) => ({ ...row, ...key, position })));
  }

  /** One more row than asked, so that the caller knows whether another page follows. */
  async boqItems(
    tx: TenantTransaction,
    tenderId: string,
    { after, limit }: { after?: number | undefined; limit: number },
  ): Promise<readonly (BoqItem & { position: number })[]> {
    return tx
      .select({
        id: tenderBoqItems.id,
        position: tenderBoqItems.position,
        itemNo: tenderBoqItems.itemNo,
        section: tenderBoqItems.section,
        descriptionEn: tenderBoqItems.descriptionEn,
        descriptionAr: tenderBoqItems.descriptionAr,
        uom: tenderBoqItems.uom,
        // As written, not padded to the column's four decimals.
        quantity: sql<string>`trim_scale(${tenderBoqItems.quantity})::text`,
        isProvisional: tenderBoqItems.isProvisional,
        isAlternative: tenderBoqItems.isAlternative,
      })
      .from(tenderBoqItems)
      .where(
        and(
          eq(tenderBoqItems.tenderId, tenderId),
          eq(tenderBoqItems.issueNo, DRAFT_ISSUE),
          after === undefined ? undefined : gt(tenderBoqItems.position, after),
        ),
      )
      .orderBy(asc(tenderBoqItems.position))
      .limit(limit + 1);
  }

  async replaceBoqItems(
    tx: TenantTransaction,
    key: TenderKey,
    rows: readonly NewBoqItem[],
  ): Promise<void> {
    await tx
      .delete(tenderBoqItems)
      .where(
        and(eq(tenderBoqItems.tenderId, key.tenderId), eq(tenderBoqItems.issueNo, DRAFT_ISSUE)),
      );
    if (rows.length === 0) return;
    await tx
      .insert(tenderBoqItems)
      .values(rows.map((row, position) => ({ ...row, ...key, position, issueNo: DRAFT_ISSUE })));
  }
}
