import { eq, isNull, sql } from 'drizzle-orm';
import type {
  AppDatabase,
  TenantTransaction,
} from '../../../platform/database/tenant-transaction.js';
import { sessionKey } from '../../../platform/database/schema/index.js';

export interface SessionKeyRow {
  readonly kid: string;
  readonly wrappedDek: Buffer;
  readonly provider: string;
}

/**
 * Wrapped data keys (ADR-0011 D2). Not tenant-scoped: a session spans tenants.
 * Creation is one `INSERT ... ON CONFLICT DO NOTHING` against the partial unique
 * index, so it is safe behind a transaction pooler and when replicas race.
 */
export class SessionKeyRepository {
  constructor(private readonly db: AppDatabase | TenantTransaction) {}

  async findActive(): Promise<SessionKeyRow | undefined> {
    const [row] = await this.db
      .select({
        kid: sessionKey.kid,
        wrappedDek: sessionKey.wrappedDek,
        provider: sessionKey.provider,
      })
      .from(sessionKey)
      .where(isNull(sessionKey.retiredAt))
      .limit(1);
    return row;
  }

  async findByKid(kid: string): Promise<SessionKeyRow | undefined> {
    const [row] = await this.db
      .select({
        kid: sessionKey.kid,
        wrappedDek: sessionKey.wrappedDek,
        provider: sessionKey.provider,
      })
      .from(sessionKey)
      .where(eq(sessionKey.kid, kid))
      .limit(1);
    return row;
  }

  /**
   * Retires the active key: the next one is wrapped under the key store's latest version.
   * Existing sessions keep reading theirs by `kid`. Returns how many were retired (0 or 1).
   */
  async retireActive(): Promise<number> {
    const retired = await this.db
      .update(sessionKey)
      .set({ retiredAt: sql`now()` })
      .where(isNull(sessionKey.retiredAt))
      .returning({ kid: sessionKey.kid });
    return retired.length;
  }

  /** Inserts the first active key; returns `undefined` when another replica won the race. */
  async insertActive(
    kid: string,
    wrappedDek: Buffer,
    provider: string,
  ): Promise<SessionKeyRow | undefined> {
    const [row] = await this.db
      .insert(sessionKey)
      .values({ kid, wrappedDek, provider })
      .onConflictDoNothing()
      .returning({
        kid: sessionKey.kid,
        wrappedDek: sessionKey.wrappedDek,
        provider: sessionKey.provider,
      });
    return row;
  }
}
