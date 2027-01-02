import { eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { NotificationClass } from '../domain/notification-class.js';
import { notificationDeliveries } from './mail-delivery.schema.js';

export type NewDelivery = typeof notificationDeliveries.$inferInsert;
export type Delivery = typeof notificationDeliveries.$inferSelect;

export type MailSuppression = 'too_old' | 'muted' | 'not_visible' | 'no_address' | 'bad_link';

/** `false` when this person already has a mail for this event. */
export async function insertDelivery(tx: TenantTransaction, row: NewDelivery): Promise<boolean> {
  const inserted = await tx
    .insert(notificationDeliveries)
    .values(row)
    .onConflictDoNothing()
    .returning({ id: notificationDeliveries.id });
  return inserted.length === 1;
}

export async function deliveryById(tx: TenantTransaction, id: string): Promise<Delivery | null> {
  const [row] = await tx
    .select()
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.id, id));
  return row ?? null;
}

export async function recordDelivery(
  tx: TenantTransaction,
  id: string,
  end: { readonly sent: true } | { readonly sent: false; readonly reason: MailSuppression },
): Promise<void> {
  await tx
    .update(notificationDeliveries)
    .set(end.sent ? { sentAt: sql`now()` } : { suppressReason: end.reason })
    .where(eq(notificationDeliveries.id, id));
}

/** Of these people, those who turned mail of this class off. */
export async function mutedInMail(
  tx: TenantTransaction,
  userIds: readonly string[],
  notificationClass: NotificationClass,
): Promise<ReadonlySet<string>> {
  const { rows } = await tx.execute<{ user_id: string }>(
    sql`select user_id from notification_muted_recipients(${sql.param([...userIds])}::uuid[], ${notificationClass}, 'email') as muted(user_id)`,
  );
  return new Set(rows.map((row) => row.user_id));
}

/** Who the identity provider knows this person as; `null` for a person who never signed in. */
export async function signInSubject(
  tx: TenantTransaction,
  userId: string,
  issuer: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ subject: string | null }>(
    sql`select notification_mail_subject(${userId}::uuid, ${issuer}) as subject`,
  );
  return rows[0]?.subject ?? null;
}
