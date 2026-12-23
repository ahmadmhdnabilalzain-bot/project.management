import { type SQL, sql } from 'drizzle-orm';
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

const WINDOW_MS = 60_000;

/**
 * The query of {@link recentChallenges}, so that a test can ask the database for its plan. The
 * cutoff is a bound value: a volatile `clock_timestamp()` there would read the whole log.
 */
export function recentChallengesQuery(userId: string, now: Date): SQL {
  const since = new Date(now.getTime() - WINDOW_MS).toISOString();
  return sql`
    select count(*)::int as made,
           (extract(epoch from min(${auditEvents.occurredAt})) * 1000)::float8 as oldest_ms
      from ${auditEvents}
     where ${auditEvents.occurredAt} > ${since}::timestamptz
       and ${auditEvents.actorId} = ${userId}
       and ${auditEvents.action} = 'signature.challenge_created'`;
}

/**
 * The challenges this person made in the last minute, in every company and project of the
 * installation: counted in the audit chain, which the tenant reads as a whole, where the challenge
 * rows are private to a company. Held under a lock on the person, so that requests made together
 * are counted one after the other. `clock` is the one that writes `occurred_at`, read after the
 * lock is held.
 */
export async function recentChallenges(
  tx: TenantTransaction,
  userId: string,
  clock: () => Date,
): Promise<{ readonly made: number; readonly oldestLeavesInSeconds: number }> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`signature:${userId}`}, 0))`,
  );
  const now = clock();
  const { rows } = await tx.execute<{ made: number; oldest_ms: number | null }>(
    recentChallengesQuery(userId, now),
  );
  const oldest = rows[0]?.oldest_ms ?? now.getTime();
  const wait = Math.ceil((oldest + WINDOW_MS - now.getTime()) / 1000);
  // Another instance's clock may be ahead of this one: never more than the window.
  return {
    made: rows[0]?.made ?? 0,
    oldestLeavesInSeconds: Math.min(WINDOW_MS / 1000, Math.max(1, wait)),
  };
}
