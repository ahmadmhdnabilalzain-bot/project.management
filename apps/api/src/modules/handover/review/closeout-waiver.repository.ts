import { and, asc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { closeoutWaiver } from '../persistence/schema.js';

export type StoredWaiver = typeof closeoutWaiver.$inferSelect;

export async function findWaiver(
  tx: TenantTransaction,
  id: string,
): Promise<StoredWaiver | undefined> {
  const [row] = await tx.select().from(closeoutWaiver).where(eq(closeoutWaiver.id, id));
  return row;
}

export async function pendingWaiver(
  tx: TenantTransaction,
  itemId: string,
): Promise<StoredWaiver | undefined> {
  const [row] = await tx
    .select()
    .from(closeoutWaiver)
    .where(and(eq(closeoutWaiver.itemId, itemId), eq(closeoutWaiver.outcome, 'pending')));
  return row;
}

export function waiversOf(tx: TenantTransaction, itemId: string): Promise<StoredWaiver[]> {
  return tx
    .select()
    .from(closeoutWaiver)
    .where(eq(closeoutWaiver.itemId, itemId))
    .orderBy(asc(closeoutWaiver.requestedAt), asc(closeoutWaiver.id));
}

export async function closeWaiver(
  tx: TenantTransaction,
  id: string,
  outcome: 'approved' | 'rejected' | 'withdrawn',
  at: Date,
): Promise<void> {
  await tx.update(closeoutWaiver).set({ outcome, decidedAt: at }).where(eq(closeoutWaiver.id, id));
}
