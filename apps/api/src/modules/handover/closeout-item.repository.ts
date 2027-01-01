import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { closeoutItem, closeoutItemRound, closeoutItemRoundFile } from './persistence/schema.js';

export type StoredItem = typeof closeoutItem.$inferSelect;
export type StoredRound = typeof closeoutItemRound.$inferSelect;
export type StoredRoundFile = typeof closeoutItemRoundFile.$inferSelect;

export function listItems(tx: TenantTransaction, limit: number): Promise<StoredItem[]> {
  return tx.select().from(closeoutItem).orderBy(asc(closeoutItem.ref)).limit(limit);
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
