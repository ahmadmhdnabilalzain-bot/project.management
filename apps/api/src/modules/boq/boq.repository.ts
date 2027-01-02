/** The statements on bills, sections and items. Row security decides what a company is given. */
import { and, asc, count, desc, eq, gt, inArray, isNotNull, max } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractParty } from '../contracts/persistence/schema.js';
import { boqBill, boqItem, boqRevision, boqSection } from './persistence/schema.js';

export type StoredBill = typeof boqBill.$inferSelect;
export type StoredRevision = typeof boqRevision.$inferSelect;
export type StoredItem = typeof boqItem.$inferSelect;
export type NewItem = typeof boqItem.$inferInsert;
export type NewSection = typeof boqSection.$inferInsert;

export interface BillWithRevision {
  readonly bill: StoredBill;
  readonly revision: StoredRevision;
}

const INSERT_CHUNK = 500;

/** The bill with its last revision. `lock` makes changes of one bill wait for each other. */
export async function findBill(
  tx: TenantTransaction,
  billId: string,
  { lock = false } = {},
): Promise<BillWithRevision | undefined> {
  const query = tx.select().from(boqBill).where(eq(boqBill.id, billId));
  const [bill] = lock ? await query.for('update') : await query;
  if (bill === undefined) return undefined;
  const [revision] = await tx
    .select()
    .from(boqRevision)
    .where(eq(boqRevision.billId, billId))
    .orderBy(desc(boqRevision.revisionNo))
    .limit(1);
  // A company given a bill before it was sent sees no revision, and so no bill.
  if (revision === undefined) return undefined;
  return { bill, revision };
}

/** The approval of the latest revision that was sent, if one was. */
export async function lastInstanceOf(
  tx: TenantTransaction,
  billId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: boqRevision.workflowInstanceId })
    .from(boqRevision)
    .where(and(eq(boqRevision.billId, billId), isNotNull(boqRevision.workflowInstanceId)))
    .orderBy(desc(boqRevision.revisionNo))
    .limit(1);
  return row?.id ?? null;
}

export async function insertRevision(
  tx: TenantTransaction,
  revision: typeof boqRevision.$inferInsert,
): Promise<void> {
  await tx.insert(boqRevision).values(revision);
}

export function listBills(
  tx: TenantTransaction,
  projectId: string,
  limit: number,
): Promise<StoredBill[]> {
  return tx
    .select()
    .from(boqBill)
    .where(eq(boqBill.projectId, projectId))
    .orderBy(desc(boqBill.createdAt), asc(boqBill.id))
    .limit(limit);
}

export function revisionsOf(
  tx: TenantTransaction,
  billIds: readonly string[],
): Promise<StoredRevision[]> {
  return tx
    .select()
    .from(boqRevision)
    .where(inArray(boqRevision.billId, [...billIds]))
    .orderBy(asc(boqRevision.revisionNo));
}

export async function itemCounts(
  tx: TenantTransaction,
  revisionIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const rows = await tx
    .select({ revisionId: boqItem.revisionId, items: count() })
    .from(boqItem)
    .where(inArray(boqItem.revisionId, [...revisionIds]))
    .groupBy(boqItem.revisionId);
  return new Map(rows.map((row) => [row.revisionId, row.items]));
}

export async function isPartyTo(
  tx: TenantTransaction,
  contractId: string,
  participantId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ role: contractParty.role })
    .from(contractParty)
    .where(
      and(eq(contractParty.contractId, contractId), eq(contractParty.participantId, participantId)),
    )
    .limit(1);
  return rows.length > 0;
}

export function sectionsOf(tx: TenantTransaction, revisionId: string) {
  return tx
    .select()
    .from(boqSection)
    .where(eq(boqSection.revisionId, revisionId))
    .orderBy(asc(boqSection.sortNo));
}

export function itemsAfter(
  tx: TenantTransaction,
  revisionId: string,
  after: number,
  limit: number,
): Promise<StoredItem[]> {
  return tx
    .select()
    .from(boqItem)
    .where(and(eq(boqItem.revisionId, revisionId), gt(boqItem.sortNo, after)))
    .orderBy(asc(boqItem.sortNo))
    .limit(limit);
}

export function allItems(tx: TenantTransaction, revisionId: string): Promise<StoredItem[]> {
  return tx
    .select()
    .from(boqItem)
    .where(eq(boqItem.revisionId, revisionId))
    .orderBy(asc(boqItem.sortNo));
}

export async function findItem(
  tx: TenantTransaction,
  revisionId: string,
  itemId: string,
): Promise<StoredItem | undefined> {
  const [item] = await tx
    .select()
    .from(boqItem)
    .where(and(eq(boqItem.revisionId, revisionId), eq(boqItem.id, itemId)));
  return item;
}

export async function itemNumberTaken(
  tx: TenantTransaction,
  revisionId: string,
  itemNo: string,
): Promise<string | undefined> {
  const [item] = await tx
    .select({ id: boqItem.id })
    .from(boqItem)
    .where(and(eq(boqItem.revisionId, revisionId), eq(boqItem.itemNo, itemNo)));
  return item?.id;
}

export async function endOfBill(
  tx: TenantTransaction,
  revisionId: string,
): Promise<{ readonly items: number; readonly lastSortNo: number }> {
  const [row] = await tx
    .select({ items: count(), last: max(boqItem.sortNo) })
    .from(boqItem)
    .where(eq(boqItem.revisionId, revisionId));
  return { items: row?.items ?? 0, lastSortNo: row?.last ?? 0 };
}

export async function insertSections(
  tx: TenantTransaction,
  sections: readonly NewSection[],
): Promise<void> {
  // A parent stands before its children, so that each chunk finds the parents it names.
  for (let at = 0; at < sections.length; at += INSERT_CHUNK) {
    await tx.insert(boqSection).values(sections.slice(at, at + INSERT_CHUNK));
  }
}

export async function insertItems(tx: TenantTransaction, items: readonly NewItem[]): Promise<void> {
  for (let at = 0; at < items.length; at += INSERT_CHUNK) {
    await tx.insert(boqItem).values(items.slice(at, at + INSERT_CHUNK));
  }
}

/** The items first: their sections are named by them. Their prices go with them. */
export async function clearRevision(tx: TenantTransaction, revisionId: string): Promise<void> {
  await tx.delete(boqItem).where(eq(boqItem.revisionId, revisionId));
  await tx.delete(boqSection).where(eq(boqSection.revisionId, revisionId));
}
