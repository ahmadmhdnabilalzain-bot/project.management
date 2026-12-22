import { and, eq, inArray, isNull } from 'drizzle-orm';
import { users } from '../../../../platform/database/schema/users.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { NotificationLocale } from '../domain/notification-class.js';
import { notificationPreferences, notifications } from './notification.schema.js';

export type NewNotification = typeof notifications.$inferInsert;

/** The planner's reads and writes. The tenant is the one the transaction bound. */
export async function activeUserLocales(
  tx: TenantTransaction,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, NotificationLocale>> {
  const found = await tx
    .select({ id: users.id, locale: users.locale })
    .from(users)
    .where(and(inArray(users.id, [...userIds]), isNull(users.deletedAt)));
  return new Map(found.map(({ id, locale }) => [id, locale === 'ar' ? 'ar' : 'en']));
}

/** `<userId>:<class>` for every class a user turned off in-app. */
export async function mutedInApp(
  tx: TenantTransaction,
  userIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const found = await tx
    .select({ userId: notificationPreferences.userId, class: notificationPreferences.class })
    .from(notificationPreferences)
    .where(
      and(
        inArray(notificationPreferences.userId, [...userIds]),
        eq(notificationPreferences.channel, 'in_app'),
        eq(notificationPreferences.enabled, false),
      ),
    );
  return new Set(found.map((row) => `${row.userId}:${row.class}`));
}

/**
 * Inserts the row unless this person already has one for this event; true when it was new.
 *
 * Only a plain insert or a bare `ON CONFLICT DO NOTHING` works here. `RETURNING` or a conflict
 * target makes PostgreSQL apply the SELECT policies to the new row, and the planner, which binds
 * no recipient, then gets 42501.
 */
export async function insertNotification(
  tx: TenantTransaction,
  row: NewNotification,
): Promise<boolean> {
  const result = await tx.insert(notifications).values(row).onConflictDoNothing();
  return result.rowCount === 1;
}
