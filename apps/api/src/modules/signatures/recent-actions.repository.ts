import { inArray, type SQL, sql } from 'drizzle-orm';
import { auditEvents } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * How often one person did a thing in the last minute, in every company and project of the
 * installation: counted in the audit chain, which the tenant reads as a whole.
 */

const WINDOW_MS = 60_000;

export interface Asked {
  readonly userId: string;
  /** Counted together; the first one names the lock. */
  readonly actions: readonly [string, ...string[]];
}

export interface RecentActions {
  readonly made: number;
  readonly oldestLeavesInSeconds: number;
}

/**
 * The query of {@link recentActions}, so that a test can ask the database for its plan. The
 * cutoff is a bound value: a volatile `clock_timestamp()` there would read the whole log.
 */
export function recentActionsQuery(asked: Asked, now: Date): SQL {
  const since = new Date(now.getTime() - WINDOW_MS).toISOString();
  return sql`
    select count(*)::int as made,
           (extract(epoch from min(${auditEvents.occurredAt})) * 1000)::float8 as oldest_ms
      from ${auditEvents}
     where ${auditEvents.occurredAt} > ${since}::timestamptz
       and ${auditEvents.actorId} = ${asked.userId}
       and ${inArray(auditEvents.action, [...asked.actions])}`;
}

/**
 * Held under a lock on the person and the action, so that requests made together are counted one
 * after the other. `clock` is the one that writes `occurred_at`, read after the lock is held.
 */
export async function recentActions(
  tx: TenantTransaction,
  asked: Asked,
  clock: () => Date,
): Promise<RecentActions> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${asked.actions[0]}:${asked.userId}`}, 0))`,
  );
  const now = clock();
  const { rows } = await tx.execute<{ made: number; oldest_ms: number | null }>(
    recentActionsQuery(asked, now),
  );
  const oldest = rows[0]?.oldest_ms ?? now.getTime();
  const wait = Math.ceil((oldest + WINDOW_MS - now.getTime()) / 1000);
  // Another instance's clock may be ahead of this one: never more than the window.
  return {
    made: rows[0]?.made ?? 0,
    oldestLeavesInSeconds: Math.min(WINDOW_MS / 1000, Math.max(1, wait)),
  };
}
