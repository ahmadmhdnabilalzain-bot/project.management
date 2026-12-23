import { sql } from 'drizzle-orm';
import { auditEvents } from '../../platform/database/schema/index.js';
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
 * The challenges this person made in the last minute, in every company and project of the
 * installation: counted in the audit chain, which the tenant reads as a whole, where the challenge
 * rows are private to a company. Held under a lock on the person, so that requests made together
 * are counted one after the other. `oldestLeavesInSeconds` is when the next one is free.
 */
export async function recentChallenges(
  tx: TenantTransaction,
  userId: string,
): Promise<{ readonly made: number; readonly oldestLeavesInSeconds: number }> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`signature:${userId}`}, 0))`,
  );
  const { rows } = await tx.execute<{ made: number; wait: number | null }>(sql`
    select count(*)::int as made,
           ceil(extract(epoch from
             min(${auditEvents.occurredAt}) + interval '1 minute' - clock_timestamp()))::int as wait
      from ${auditEvents}
     where ${auditEvents.occurredAt} > clock_timestamp() - interval '1 minute'
       and ${auditEvents.actorId} = ${userId}
       and ${auditEvents.action} = 'signature.challenge_created'`);
  // Never zero or less: the two clocks, the application's and the database's, may differ a little.
  return { made: rows[0]?.made ?? 0, oldestLeavesInSeconds: Math.max(1, rows[0]?.wait ?? 1) };
}
