import type { Database } from '../../src/platform/database/database.js';
import type { RequestScope } from '../../src/platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import type {
  IdempotencyScope,
  IdempotencyStore,
  StoredKey,
  StoredResponse,
} from '../../src/platform/idempotency/idempotency.store.js';
import { createStub } from './create-stub.js';

const idOf = (scope: IdempotencyScope): string => `${scope.tenantId}|${scope.userId}|${scope.key}`;

interface Row {
  fingerprint: string;
  response: StoredResponse | null;
}

/**
 * An in-memory `IdempotencyStore` with the real store's contract: a claim row
 * exists until the response is recorded, `find` sees completed rows only, and
 * the fake database below rolls everything back when the work throws.
 */
export class FakeIdempotencyStore implements IdempotencyStore {
  rows = new Map<string, Row>();
  lockTimeout = '0';
  readonly calls: string[] = [];
  /** Set to make the next `claim` fail like Postgres does when the lock wait expires. */
  failNextClaimWithLockTimeout = false;
  /** Set to make `find` miss once after a lost claim (the owner's row vanished). */
  hideRowsFromFindOnce = false;

  readLockTimeout(): Promise<string> {
    this.calls.push('readLockTimeout');
    return Promise.resolve(this.lockTimeout);
  }

  setLockTimeout(_tx: unknown, setting: string): Promise<void> {
    this.calls.push(`setLockTimeout:${setting}`);
    this.lockTimeout = setting;
    return Promise.resolve();
  }

  claim(_tx: unknown, scope: IdempotencyScope, fingerprint: string): Promise<boolean> {
    this.calls.push('claim');
    if (this.failNextClaimWithLockTimeout) {
      this.failNextClaimWithLockTimeout = false;
      return Promise.reject(
        Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }),
      );
    }
    if (this.rows.has(idOf(scope))) {
      return Promise.resolve(false);
    }
    this.rows.set(idOf(scope), { fingerprint, response: null });
    return Promise.resolve(true);
  }

  find(_tx: unknown, scope: IdempotencyScope): Promise<StoredKey | null> {
    this.calls.push('find');
    const row = this.rows.get(idOf(scope));
    if (this.hideRowsFromFindOnce) {
      this.hideRowsFromFindOnce = false;
      this.rows.delete(idOf(scope));
      return Promise.resolve(null);
    }
    return Promise.resolve(
      row?.response ? { fingerprint: row.fingerprint, response: row.response } : null,
    );
  }

  record(_tx: unknown, scope: IdempotencyScope, response: StoredResponse): Promise<void> {
    this.calls.push('record');
    const row = this.rows.get(idOf(scope));
    if (row === undefined) {
      return Promise.reject(new Error('missing claim row'));
    }
    row.response = response;
    return Promise.resolve();
  }

  purgeExpired(): Promise<number> {
    this.calls.push('purgeExpired');
    return Promise.resolve(0);
  }

  /** Rows that would survive a commit: only completed ones. */
  committed(): number {
    return [...this.rows.values()].filter((row) => row.response !== null).length;
  }
}

/** A `withTenant` that rolls the fake store back when the work throws, like a real transaction. */
export function fakeDatabaseOver(
  store: FakeIdempotencyStore,
): Pick<Database, 'withTenant' | 'withScope'> & { readonly scopes: RequestScope[] } {
  const withTenant = async <T>(
    _tenantId: string,
    fn: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> => {
    const snapshot = new Map([...store.rows].map(([id, row]) => [id, { ...row }] as const));
    try {
      return await fn(createStub<TenantTransaction>({}));
    } catch (error) {
      store.rows = snapshot;
      throw error;
    }
  };
  const scopes: RequestScope[] = [];
  return {
    scopes,
    withTenant,
    withScope: <T>(scope: RequestScope, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> => {
      scopes.push(scope);
      return withTenant(scope.tenantId, fn);
    },
  };
}
