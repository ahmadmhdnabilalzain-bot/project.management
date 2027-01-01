import { PROBLEM_CODES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { SEARCH_LIMITS, type WindowCounter } from '../../platform/search/index.js';

const WINDOW_MS = 60_000;

/** 429 with how long to wait; the controller turns `retryAfterSeconds` into the header. */
export class SearchRateLimitedError extends DomainError {
  constructor(
    readonly retryAfterSeconds: number,
    readonly limit: 'person' | 'tenant',
  ) {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many searches. Try again shortly.');
  }
}

/** One person asks only so often: a common word costs as much as a whole project. */
export async function admit(
  counter: WindowCounter | undefined,
  userId: string,
  nowMs: number,
): Promise<void> {
  // Without a shared store there is no limit to hold, and search stays shut.
  if (counter === undefined) throw new Error('Search has no shared store to count requests in.');
  const window = Math.floor(nowMs / WINDOW_MS);
  const asked = await counter.incrementWindow(
    `search:rate:${userId}:${String(window)}`,
    (window + 2) * WINDOW_MS,
  );
  if (asked <= SEARCH_LIMITS.perPersonPerMinute) return;
  const wait = Math.ceil(((window + 1) * WINDOW_MS - nowMs) / 1000);
  throw new SearchRateLimitedError(Math.max(1, wait), 'person');
}

/**
 * Takes one of the tenant's places for as long as the transaction lasts. The database holds them,
 * so every instance of the API counts the same ones and a request that dies gives its place back.
 */
export async function takeTenantPlace(tx: TenantTransaction, tenantId: string): Promise<void> {
  for (let place = 0; place < SEARCH_LIMITS.perTenantAtOnce; place += 1) {
    const key = `search:${tenantId}:${String(place)}`;
    const { rows } = await tx.execute(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) as taken`,
    );
    if ((rows as { taken: boolean }[])[0]?.taken === true) return;
  }
  throw new SearchRateLimitedError(1, 'tenant');
}
