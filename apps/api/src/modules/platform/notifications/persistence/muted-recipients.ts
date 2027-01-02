import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';

/** The most ids `notification_muted_recipients` takes in one call. */
const MUTED_BATCH = 1000;

/** Of these people, those who turned this class off on this channel. */
export async function mutedRecipients(
  tx: TenantTransaction,
  userIds: readonly string[],
  notificationClass: string,
  channel: 'in_app' | 'email',
): Promise<readonly string[]> {
  const muted: string[] = [];
  // In turn: they share the transaction's one connection.
  for (let start = 0; start < userIds.length; start += MUTED_BATCH) {
    const ids = sql.param(userIds.slice(start, start + MUTED_BATCH));
    const { rows } = await tx.execute<{ user_id: string }>(
      sql`select user_id from notification_muted_recipients(${ids}::uuid[], ${notificationClass}, ${channel}) as muted(user_id)`,
    );
    muted.push(...rows.map((row) => row.user_id));
  }
  return muted;
}
