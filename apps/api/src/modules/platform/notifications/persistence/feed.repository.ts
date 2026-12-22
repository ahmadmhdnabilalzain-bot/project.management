import { and, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { users } from '../../../../platform/database/schema/users.js';
import type { NotificationLocale } from '../domain/notification-class.js';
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
  return (
    tx
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientUserId, recipientUserId),
          page.before === undefined ? undefined : lt(notifications.seq, page.before),
          page.unreadOnly ? isNull(notifications.readAt) : undefined,
        ),
      )
      // `nulls last` is how the feed indexes are built: a bare DESC would sort every row instead.
      .orderBy(sql`${notifications.seq} desc nulls last`)
      .limit(page.limit)
  );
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

/** The language the reader chose. Anything the feed has no messages for reads as English. */
export async function readerLocale(
  tx: TenantTransaction,
  userId: string,
): Promise<NotificationLocale> {
  const [user] = await tx.select({ locale: users.locale }).from(users).where(eq(users.id, userId));
  return user?.locale === 'ar' ? 'ar' : 'en';
}
