import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { grtSignatureChallenge } from './signature-evidence.schema.js';

export type NewChallenge = Omit<
  typeof grtSignatureChallenge.$inferInsert,
  'expiresAt' | 'consumedAt' | 'consumedByEventId'
>;

/** Inserts a challenge that expires `ttlSeconds` from now on the database clock. */
export async function insertChallenge(
  tx: TenantTransaction,
  challenge: NewChallenge,
  ttlSeconds: number,
): Promise<Date> {
  const [row] = await tx
    .insert(grtSignatureChallenge)
    .values({
      ...challenge,
      expiresAt: sql`clock_timestamp() + make_interval(secs => ${ttlSeconds})`,
    })
    .returning({ expiresAt: grtSignatureChallenge.expiresAt });
  if (row === undefined) throw new Error('The challenge insert returned no row.');
  return row.expiresAt;
}
