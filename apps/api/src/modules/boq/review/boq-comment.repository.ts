/** The statements on review comments. Row security keeps a price comment from the consultant. */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { boqReviewComment, boqReviewPriceComment } from '../persistence/review-schema.js';
import { boqItem, boqRevision } from '../persistence/schema.js';

const tableOf = (onPrice: boolean) => (onPrice ? boqReviewPriceComment : boqReviewComment);

export type StoredComment = typeof boqReviewComment.$inferSelect & { readonly onPrice: boolean };
export type NewComment = typeof boqReviewComment.$inferInsert;

/**
 * Row security lets the companies of the contract read a comment on a price; which of their people
 * may is the caller's role, so the caller says whether it `readsPrices`.
 */
export async function commentsOf(
  tx: TenantTransaction,
  billId: string,
  readsPrices: boolean,
): Promise<StoredComment[]> {
  const found: StoredComment[] = [];
  for (const onPrice of readsPrices ? [false, true] : [false]) {
    const table = tableOf(onPrice);
    const rows = await tx.select().from(table).where(eq(table.billId, billId));
    found.push(...rows.map((row) => ({ ...row, onPrice })));
  }
  return found.sort((a, b) => a.raisedAt.getTime() - b.raisedAt.getTime());
}

export async function findComment(
  tx: TenantTransaction,
  billId: string,
  commentId: string,
  readsPrices: boolean,
): Promise<StoredComment | undefined> {
  return (await commentsOf(tx, billId, readsPrices)).find((comment) => comment.id === commentId);
}

export async function insertComment(
  tx: TenantTransaction,
  onPrice: boolean,
  comment: NewComment & { readonly contractId: string | null },
): Promise<void> {
  const { contractId, ...shared } = comment;
  if (!onPrice) await tx.insert(boqReviewComment).values(shared);
  else if (contractId !== null) {
    await tx.insert(boqReviewPriceComment).values({ ...shared, contractId });
  } else throw new Error('A price comment needs the contract of its bill.');
}

export async function updateComment(
  tx: TenantTransaction,
  comment: StoredComment,
  change: Partial<Pick<NewComment, 'status' | 'answer' | 'answeredBy' | 'answeredAt'>>,
): Promise<void> {
  const table = tableOf(comment.onPrice);
  await tx.update(table).set(change).where(eq(table.id, comment.id));
}

export async function revisionNumbers(
  tx: TenantTransaction,
  billId: string,
): Promise<ReadonlyMap<string, number>> {
  const rows = await tx
    .select({ id: boqRevision.id, revisionNo: boqRevision.revisionNo })
    .from(boqRevision)
    .where(eq(boqRevision.billId, billId))
    .orderBy(asc(boqRevision.revisionNo));
  return new Map(rows.map((row) => [row.id, row.revisionNo]));
}

/** The items of one revision that stand for the given lineages. */
export async function itemsOfLineages(
  tx: TenantTransaction,
  revisionId: string,
  lineageIds: readonly string[],
) {
  if (lineageIds.length === 0) return [];
  return tx
    .select({ id: boqItem.id, lineageId: boqItem.lineageId, itemNo: boqItem.itemNo })
    .from(boqItem)
    .where(and(eq(boqItem.revisionId, revisionId), inArray(boqItem.lineageId, [...lineageIds])));
}
