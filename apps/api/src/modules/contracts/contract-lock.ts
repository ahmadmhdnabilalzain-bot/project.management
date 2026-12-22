import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * Orders giving a contract role against ending the holder's appointment, so that neither misses the
 * other: a role is given under the shared lock, an appointment ends under the exclusive one. Both
 * are held until the transaction ends.
 */
export async function lockAppointment(
  tx: TenantTransaction,
  participantId: string,
  mode: 'shared' | 'exclusive',
): Promise<void> {
  const key = sql`hashtextextended(${`contract-appointment:${participantId}`}, 0)`;
  await tx.execute(
    mode === 'shared'
      ? sql`select pg_advisory_xact_lock_shared(${key})`
      : sql`select pg_advisory_xact_lock(${key})`,
  );
}
