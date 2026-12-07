import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { createStub } from './create-stub.js';
import type {
  DestroyResult,
  NewDataKey,
  PersonDataKeyStore,
  StoredDataKey,
} from '../../src/platform/crypto/person-data-key-store.js';

/**
 * An in-memory {@link PersonDataKeyStore} for unit tests, with the same semantics as the
 * Drizzle one: one row per subject, insert-if-absent, destroy tombstones and never deletes.
 * Keys are sequential UUIDs so tests are deterministic. Lives under test/ so it never ships in the build.
 */
export class InMemoryPersonDataKeyStore implements PersonDataKeyStore {
  readonly rows = new Map<string, StoredDataKey>();
  private counter = 0;

  findBySubject(_tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null> {
    return Promise.resolve(this.rows.get(subjectId) ?? null);
  }

  findByKeyId(_tx: TenantTransaction, keyId: string): Promise<StoredDataKey | null> {
    return Promise.resolve([...this.rows.values()].find((row) => row.keyId === keyId) ?? null);
  }

  insertIfAbsent(_tx: TenantTransaction, key: NewDataKey): Promise<boolean> {
    if (this.rows.has(key.subjectId)) {
      return Promise.resolve(false);
    }
    this.counter += 1;
    this.rows.set(key.subjectId, {
      subjectId: key.subjectId,
      keyId: `00000000-0000-4000-8000-${String(this.counter).padStart(12, '0')}`,
      wrapped: { wrappingKeyId: key.wrappingKeyId, bytes: key.wrappedBytes },
      destroyedAt: null,
    });
    return Promise.resolve(true);
  }

  destroy(_tx: TenantTransaction, subjectId: string): Promise<DestroyResult> {
    const row = this.rows.get(subjectId);
    if (row === undefined) {
      this.counter += 1;
      const keyId = `00000000-0000-4000-8000-${String(this.counter).padStart(12, '0')}`;
      this.rows.set(subjectId, { subjectId, keyId, wrapped: null, destroyedAt: new Date(0) });
      return Promise.resolve({ outcome: 'tombstoned_without_key', keyId });
    }
    if (row.destroyedAt !== null) {
      return Promise.resolve({ outcome: 'already_destroyed', keyId: null });
    }
    this.rows.set(subjectId, { ...row, wrapped: null, destroyedAt: new Date(0) });
    return Promise.resolve({ outcome: 'destroyed', keyId: row.keyId });
  }
}

/** A transaction stub whose only job is to answer which tenant is bound. `null` models a caller that forgot `withTenant`. */
export function transactionForTenant(tenantId: string | null): TenantTransaction {
  return createStub<TenantTransaction>({
    execute: () => Promise.resolve({ rows: [{ tenant_id: tenantId }] }),
  });
}
