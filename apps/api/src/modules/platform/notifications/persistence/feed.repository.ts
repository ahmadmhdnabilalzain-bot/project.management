import { and, desc, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { notifications } from './notification.schema.js';

export type StoredNotification = typeof notifications.$inferSelect;

/**
 * The reader's rows. The transaction must bind the reader (`app.party_org_id` and their user
 * key): row security holds every statement to it, and `recipientUserId` repeats it in the query,
 * which the feed indexes need.
 */
export function feedRows(
  tx: TenantTransaction,
  recipientUserId: string,
  page: { readonly limit: number; readonly before?: number; readonly unreadOnly?: boolean },
): Promise<StoredNotification[]> {
  return tx
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientUserId, recipientUserId),
        page.before === undefined ? undefined : lt(notifications.seq, page.before),
        page.unreadOnly ? isNull(notifications.readAt) : undefined,
      ),
    )
    .orderBy(desc(notifications.seq))
    .limit(page.limit);
}

export async function findRow(
  tx: TenantTransaction,
  recipientUserId: string,
  id: string,
): Promise<StoredNotification | undefined> {
  const [row] = await tx
    .select()
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.recipientUserId, recipientUserId)));
  return row;
}

/** Sets the read time once; a row already read keeps its first one. */
export async function setRead(
  tx: TenantTransaction,
  recipientUserId: string,
  which: { readonly id: string } | { readonly upToSeq: number },
): Promise<void> {
  await tx
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      and(
        eq(notifications.recipientUserId, recipientUserId),
        isNull(notifications.readAt),
        'id' in which ? eq(notifications.id, which.id) : lte(notifications.seq, which.upToSeq),
      ),
    );
}
