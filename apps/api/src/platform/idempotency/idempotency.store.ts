import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** Who owns a key: the tenant and that tenant's own user row. */
export interface IdempotencyScope {
  readonly tenantId: string;
  readonly userId: string;
  readonly key: string;
}

/** A stored 2xx response, as replayed. Headers are the allow-list only. */
export interface StoredResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** `null` for a response with no body. */
  readonly body: unknown;
}

export interface StoredKey {
  readonly fingerprint: string;
  readonly response: StoredResponse;
}

/**
 * What the service needs from storage. Every method runs inside the caller's
 * tenant transaction, so row-level security is the tenant boundary and the
 * claim commits or rolls back with the business change.
 */
export interface IdempotencyStore {
  /** The current `lock_timeout` setting text, to restore after the claim. */
  readLockTimeout(tx: TenantTransaction): Promise<string>;
  setLockTimeout(tx: TenantTransaction, setting: string): Promise<void>;
  /**
   * Inserts the claim row. If a live row exists the statement waits on its
   * unique index while the owner's transaction is open, then returns `false`
   * (owner committed). An expired row is taken over (`true`). Raises SQLSTATE
   * 55P03 when the wait exceeds `lock_timeout`.
   */
  claim(
    tx: TenantTransaction,
    scope: IdempotencyScope,
    fingerprint: string,
    retentionSeconds: number,
  ): Promise<boolean>;
  /** A committed key of this scope, or `null`. */
  find(tx: TenantTransaction, scope: IdempotencyScope): Promise<StoredKey | null>;
  /** Writes the response into this transaction's claim row. */
  record(tx: TenantTransaction, scope: IdempotencyScope, response: StoredResponse): Promise<void>;
  /** Deletes up to `limit` expired rows of the transaction's tenant; returns how many. */
  purgeExpired(tx: TenantTransaction, limit: number): Promise<number>;
}

interface KeyRow extends Record<string, unknown> {
  request_fingerprint: string;
  response_status: number;
  response_headers: Record<string, string>;
  response_body: unknown;
}

/**
 * Raw SQL on purpose: `ON CONFLICT ... DO UPDATE ... WHERE` with a database
 * clock (`now()`) is the whole point, and the statements are short. Values are
 * always bound; the table name is fixed.
 */
export class PostgresIdempotencyStore implements IdempotencyStore {
  async readLockTimeout(tx: TenantTransaction): Promise<string> {
    const result = await tx.execute<{ setting: string }>(
      sql`select current_setting('lock_timeout') as setting`,
    );
    return result.rows[0]?.setting ?? '0';
  }

  async setLockTimeout(tx: TenantTransaction, setting: string): Promise<void> {
    // is_local = true: the setting dies with the transaction, so a pooled connection never keeps it.
    await tx.execute(sql`select set_config('lock_timeout', ${setting}, true)`);
  }

  async claim(
    tx: TenantTransaction,
    scope: IdempotencyScope,
    fingerprint: string,
    retentionSeconds: number,
  ): Promise<boolean> {
    const result = await tx.execute(
      sql`insert into idempotency_key as k (tenant_id, user_id, key, request_fingerprint, expires_at)
          values (${scope.tenantId}, ${scope.userId}, ${scope.key}, ${fingerprint},
                  now() + ${retentionSeconds} * interval '1 second')
          on conflict (tenant_id, user_id, key) do update
            set request_fingerprint = excluded.request_fingerprint,
                response_status = null, response_headers = null, response_body = null,
                created_at = now(), expires_at = excluded.expires_at
            where k.expires_at <= now()`,
    );
    return (result.rowCount ?? 0) > 0;
  }

  async find(tx: TenantTransaction, scope: IdempotencyScope): Promise<StoredKey | null> {
    const result = await tx.execute<KeyRow>(
      sql`select request_fingerprint, response_status, response_headers, response_body
          from idempotency_key
          where tenant_id = ${scope.tenantId} and user_id = ${scope.userId} and key = ${scope.key}
            and response_status is not null and expires_at > now()`,
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return {
      fingerprint: row.request_fingerprint,
      response: {
        status: row.response_status,
        headers: row.response_headers,
        body: row.response_body,
      },
    };
  }

  async record(
    tx: TenantTransaction,
    scope: IdempotencyScope,
    response: StoredResponse,
  ): Promise<void> {
    const result = await tx.execute(
      sql`update idempotency_key
          set response_status = ${response.status},
              response_headers = ${JSON.stringify(response.headers)}::jsonb,
              response_body = ${response.body === null ? null : JSON.stringify(response.body)}::jsonb
          where tenant_id = ${scope.tenantId} and user_id = ${scope.userId} and key = ${scope.key}`,
    );
    if ((result.rowCount ?? 0) !== 1) {
      throw new Error('The idempotency claim row is missing: the response cannot be recorded.');
    }
  }

  async purgeExpired(tx: TenantTransaction, limit: number): Promise<number> {
    const result = await tx.execute(
      sql`delete from idempotency_key
          where ctid in (select ctid from idempotency_key where expires_at <= now() limit ${limit})`,
    );
    return result.rowCount ?? 0;
  }
}
