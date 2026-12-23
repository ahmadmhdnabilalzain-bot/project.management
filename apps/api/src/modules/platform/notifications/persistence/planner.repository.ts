import { and, inArray, isNull, sql } from 'drizzle-orm';
import { users } from '../../../../platform/database/schema/users.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { NotificationLocale } from '../domain/notification-class.js';
import { notifications } from './notification.schema.js';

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

/** The most ids `notification_muted_recipients` accepts in one call. */
const MUTED_BATCH = 1000;

/** `<userId>:<class>` for every one of these classes a named user turned off in-app. */
export async function mutedInApp(
  tx: TenantTransaction,
  userIds: readonly string[],
  classes: Iterable<string>,
): Promise<ReadonlySet<string>> {
  const muted = new Set<string>();
  for (const notificationClass of new Set(classes)) {
    for (let start = 0; start < userIds.length; start += MUTED_BATCH) {
      const ids = sql.param(userIds.slice(start, start + MUTED_BATCH));
      const { rows } = await tx.execute<{ user_id: string }>(
        sql`select user_id from notification_muted_recipients(${ids}::uuid[], ${notificationClass}, 'in_app') as muted(user_id)`,
      );
      rows.forEach((row) => muted.add(`${row.user_id}:${notificationClass}`));
    }
  }
  return muted;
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

/**
 * Who sent a workflow instance, in any cycle, by the transaction's tenant and project only: the
 * planner binds no organisation, so it cannot read the instance itself.
 */
export async function instanceSubmitters(
  tx: TenantTransaction,
  instanceId: string,
): Promise<readonly { userId: string; organisationId: string }[]> {
  const result = await tx.execute<{ userId: string; organisationId: string }>(
    sql`select user_id as "userId", organisation_id as "organisationId"
          from workflow_instance_submitters(${instanceId}::uuid)`,
  );
  return result.rows;
}
