import { and, asc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { closeoutDueRequest } from '../persistence/schema.js';

export type StoredDueRequest = typeof closeoutDueRequest.$inferSelect;

export async function findDueRequest(
  tx: TenantTransaction,
  id: string,
): Promise<StoredDueRequest | undefined> {
  const [row] = await tx.select().from(closeoutDueRequest).where(eq(closeoutDueRequest.id, id));
  return row;
}

export async function pendingDueRequest(
  tx: TenantTransaction,
  itemId: string,
): Promise<StoredDueRequest | undefined> {
  const [row] = await tx
    .select()
    .from(closeoutDueRequest)
    .where(and(eq(closeoutDueRequest.itemId, itemId), eq(closeoutDueRequest.outcome, 'pending')));
  return row;
}

export function dueRequestsOf(tx: TenantTransaction, itemId: string): Promise<StoredDueRequest[]> {
  return tx
    .select()
    .from(closeoutDueRequest)
    .where(eq(closeoutDueRequest.itemId, itemId))
    .orderBy(asc(closeoutDueRequest.requestedAt), asc(closeoutDueRequest.id));
}

export async function closeDueRequest(
  tx: TenantTransaction,
  id: string,
  outcome: 'approved' | 'rejected' | 'withdrawn',
  at: Date,
): Promise<void> {
  await tx
    .update(closeoutDueRequest)
    .set({ outcome, decidedAt: at })
    .where(eq(closeoutDueRequest.id, id));
}
