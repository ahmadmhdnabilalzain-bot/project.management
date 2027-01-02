import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { HandoverCaller } from './handover.access.js';
import {
  closeoutItem,
  closeoutItemDueChange,
  closeoutItemReopening,
  closeoutItemRound,
  NO_REVIEW_INSTANCE,
  closeoutItemRoundFile,
} from './persistence/schema.js';

export type StoredItem = typeof closeoutItem.$inferSelect;
export type StoredRound = typeof closeoutItemRound.$inferSelect;
export type StoredRoundFile = typeof closeoutItemRoundFile.$inferSelect;

/** By reference, which is unique in a project; `after` is the last reference of the page before. */
export function listItems(
  tx: TenantTransaction,
  limit: number,
  after?: string,
): Promise<StoredItem[]> {
  return tx
    .select()
    .from(closeoutItem)
    .where(after === undefined ? undefined : gt(closeoutItem.ref, after))
    .orderBy(asc(closeoutItem.ref))
    .limit(limit);
}

/** `lock` takes the row for the rest of the transaction, so a second writer waits. */
export async function findItem(
  tx: TenantTransaction,
  id: string,
  options: { readonly lock?: boolean } = {},
): Promise<StoredItem | undefined> {
  const query = tx.select().from(closeoutItem).where(eq(closeoutItem.id, id));
  const [row] = options.lock === true ? await query.for('update') : await query;
  return row;
}

export async function existingStandardKeys(tx: TenantTransaction): Promise<Set<string>> {
  const rows = await tx
    .select({ key: closeoutItem.standardKey })
    .from(closeoutItem)
    .where(sql`${closeoutItem.standardKey} is not null`);
  return new Set(rows.map((row) => row.key ?? ''));
}

/** Two generations at once add each standard item once: the second finds them there. */
export async function lockChecklist(tx: TenantTransaction, projectId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`closeout-checklist:${projectId}`}, 0))`,
  );
}

export function roundsOf(tx: TenantTransaction, itemId: string): Promise<StoredRound[]> {
  return tx
    .select()
    .from(closeoutItemRound)
    .where(eq(closeoutItemRound.itemId, itemId))
    .orderBy(asc(closeoutItemRound.roundNo));
}

export async function filesOfRounds(
  tx: TenantTransaction,
  roundIds: readonly string[],
): Promise<StoredRoundFile[]> {
  if (roundIds.length === 0) return [];
  return tx
    .select()
    .from(closeoutItemRoundFile)
    .where(inArray(closeoutItemRoundFile.roundId, [...roundIds]))
    .orderBy(asc(closeoutItemRoundFile.name), asc(closeoutItemRoundFile.id));
}

/** Every item the meter counts: required, and not set aside. Bounded by what a project holds. */
export function requiredItems(tx: TenantTransaction): Promise<StoredItem[]> {
  return tx
    .select()
    .from(closeoutItem)
    .where(and(eq(closeoutItem.required, true), ne(closeoutItem.status, 'not_applicable')))
    .orderBy(sql`${closeoutItem.dueOn} asc nulls last`, asc(closeoutItem.ref));
}

export function dueChangesOf(tx: TenantTransaction, itemId: string) {
  return tx
    .select()
    .from(closeoutItemDueChange)
    .where(eq(closeoutItemDueChange.itemId, itemId))
    .orderBy(closeoutItemDueChange.changedAt, closeoutItemDueChange.id);
}

/** Keeps a move of an item's due date; `item` is the item as it was before the move. */
export async function recordDueMove(
  tx: TenantTransaction,
  {
    principal,
    projectId,
  }: {
    readonly principal: Pick<HandoverCaller['principal'], 'tenantId' | 'userId' | 'orgId'>;
    readonly projectId: string;
  },
  item: StoredItem,
  toOn: string | null,
  changedAt: Date,
): Promise<void> {
  await tx.insert(closeoutItemDueChange).values({
    id: randomUUID(),
    tenantId: principal.tenantId,
    projectId,
    itemId: item.id,
    fromOn: item.dueOn,
    toOn,
    changedBy: principal.userId,
    changedOrgId: principal.orgId,
    changedAt,
  });
}

/** The instance that reviewed the latest round, or null before the first one. */
export async function lastReviewInstance(
  tx: TenantTransaction,
  itemId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ instanceId: closeoutItemRound.reviewInstanceId })
    .from(closeoutItemRound)
    .where(eq(closeoutItemRound.itemId, itemId))
    .orderBy(desc(closeoutItemRound.roundNo))
    .limit(1);
  const instanceId = row?.instanceId;
  return instanceId === undefined || instanceId === NO_REVIEW_INSTANCE ? null : instanceId;
}

export function reopeningsOf(tx: TenantTransaction, itemId: string) {
  return tx
    .select()
    .from(closeoutItemReopening)
    .where(eq(closeoutItemReopening.itemId, itemId))
    .orderBy(asc(closeoutItemReopening.reopenedAt), asc(closeoutItemReopening.id));
}

/** Every one of them: a schedule that is cut would certify less than is open. */
export function openWithoutBlocking(tx: TenantTransaction): Promise<StoredItem[]> {
  return tx
    .select()
    .from(closeoutItem)
    .where(
      and(
        notInArray(closeoutItem.status, ['accepted', 'not_applicable']),
        or(eq(closeoutItem.required, false), eq(closeoutItem.status, 'waived')),
      ),
    )
    .orderBy(asc(closeoutItem.ref));
}
