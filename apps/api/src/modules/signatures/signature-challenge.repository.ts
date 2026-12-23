import { and, count, eq, gt, sql } from 'drizzle-orm';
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

/**
 * How many challenges this person made in the last minute, held under a lock on the person so that
 * requests made together are counted one after the other. The database clock counts.
 */
export async function countRecentChallenges(
  tx: TenantTransaction,
  userId: string,
): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`signature:${userId}`}, 0))`,
  );
  const [row] = await tx
    .select({ made: count() })
    .from(grtSignatureChallenge)
    .where(
      and(
        eq(grtSignatureChallenge.userId, userId),
        gt(grtSignatureChallenge.createdAt, sql`clock_timestamp() - interval '1 minute'`),
      ),
    );
  return row?.made ?? 0;
}
