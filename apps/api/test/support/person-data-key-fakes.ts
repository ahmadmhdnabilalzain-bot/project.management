import type {
  DestroyResult,
  NewDataKey,
  PersonDataKeyStore,
  StoredDataKey,
} from '../../src/platform/crypto/person-data-key-store.js';
import type { EscrowCopy } from '../../src/platform/crypto/escrow.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { createStub } from './create-stub.js';

/**
 * An in-memory {@link PersonDataKeyStore} for unit tests, with the same semantics as the Drizzle
 * one: versions per person with at most one current, insert-current-if-absent, retire, re-wrap,
 * and destroy tombstoning every version (or writing a tombstone for a person with no key) and
 * never deleting. Key ids come from the caller. Lives under test/ so it never ships in the build.
 */
export class InMemoryPersonDataKeyStore implements PersonDataKeyStore {
  /** Every version, in insertion order. Tests read and edit it directly. */
  rows: StoredDataKey[] = [];
  private tombstones = 0;

  findCurrent(_tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null> {
    return Promise.resolve(
      this.rows.find((row) => row.subjectId === subjectId && row.isCurrent) ?? null,
    );
  }

  findByKeyId(_tx: TenantTransaction, keyId: string): Promise<StoredDataKey | null> {
    return Promise.resolve(this.rows.find((row) => row.keyId === keyId) ?? null);
  }

  listLive(_tx: TenantTransaction, subjectId: string): Promise<readonly StoredDataKey[]> {
    return Promise.resolve(
      this.rows.filter((row) => row.subjectId === subjectId && row.destroyedAt === null),
    );
  }

  insertCurrentIfAbsent(_tx: TenantTransaction, key: NewDataKey): Promise<boolean> {
    if (this.rows.some((row) => row.subjectId === key.subjectId && row.isCurrent)) {
      return Promise.resolve(false);
    }
    this.rows.push({
      subjectId: key.subjectId,
      keyId: key.keyId,
      isCurrent: true,
      wrapped: { wrappingKeyId: key.wrappingKeyId, bytes: key.wrappedBytes },
      escrow: key.escrow,
      destroyedAt: null,
      lostAt: null,
    });
    return Promise.resolve(true);
  }

  retireCurrent(
    _tx: TenantTransaction,
    subjectId: string,
    keyId: string,
  ): Promise<StoredDataKey | null> {
    const index = this.rows.findIndex(
      (row) =>
        row.subjectId === subjectId &&
        row.keyId === keyId &&
        row.isCurrent &&
        row.destroyedAt === null,
    );
    const row = this.rows[index];
    if (row === undefined) {
      return Promise.resolve(null);
    }
    this.rows[index] = { ...row, isCurrent: false };
    return Promise.resolve(row);
  }

  updateWrapped(
    _tx: TenantTransaction,
    keyId: string,
    wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array },
  ): Promise<boolean> {
    const index = this.rows.findIndex((row) => row.keyId === keyId && row.destroyedAt === null);
    const row = this.rows[index];
    if (row === undefined) {
      return Promise.resolve(false);
    }
    this.rows[index] = { ...row, wrapped, lostAt: null };
    return Promise.resolve(true);
  }

  updateEscrow(_tx: TenantTransaction, keyId: string, escrow: EscrowCopy): Promise<boolean> {
    const index = this.rows.findIndex((row) => row.keyId === keyId && row.destroyedAt === null);
    const row = this.rows[index];
    if (row === undefined) {
      return Promise.resolve(false);
    }
    this.rows[index] = { ...row, escrow };
    return Promise.resolve(true);
  }

  listSubjects(
    _tx: TenantTransaction,
    after: string | null,
    limit: number,
  ): Promise<readonly string[]> {
    const subjects = this.rows
      .filter((row) => row.destroyedAt === null)
      .map((row) => row.subjectId)
      .filter((subject) => after === null || subject > after);
    return Promise.resolve([...new Set(subjects)].sort().slice(0, limit));
  }

  markLost(
    _tx: TenantTransaction,
    keyId: string,
    _reason: string,
    wrapped: Uint8Array,
  ): Promise<boolean> {
    const index = this.rows.findIndex(
      (row) =>
        row.keyId === keyId &&
        row.destroyedAt === null &&
        row.lostAt === null &&
        row.wrapped !== null &&
        Buffer.from(row.wrapped.bytes).equals(wrapped),
    );
    const row = this.rows[index];
    if (row === undefined) {
      return Promise.resolve(false);
    }
    this.rows[index] = { ...row, lostAt: new Date(0) };
    return Promise.resolve(true);
  }

  clearLost(_tx: TenantTransaction, keyId: string): Promise<boolean> {
    const index = this.rows.findIndex((row) => row.keyId === keyId && row.lostAt !== null);
    const row = this.rows[index];
    if (row === undefined) {
      return Promise.resolve(false);
    }
    this.rows[index] = { ...row, lostAt: null };
    return Promise.resolve(true);
  }

  countLost(_tx: TenantTransaction): Promise<number> {
    return Promise.resolve(
      this.rows.filter((row) => row.destroyedAt === null && row.lostAt !== null).length,
    );
  }

  sampleByWrappingKey(_tx: TenantTransaction): Promise<readonly StoredDataKey[]> {
    return Promise.resolve(this.rows.filter((row) => row.wrapped !== null && row.lostAt === null));
  }

  listSubjectsWrappedBy(
    _tx: TenantTransaction,
    wrappingKeyId: string,
    limit: number,
  ): Promise<readonly string[]> {
    const subjects = this.rows
      .filter((row) => row.wrapped?.wrappingKeyId === wrappingKeyId && row.lostAt === null)
      .map((row) => row.subjectId);
    return Promise.resolve([...new Set(subjects)].sort().slice(0, limit));
  }

  destroy(_tx: TenantTransaction, subjectId: string): Promise<DestroyResult> {
    let tombstone: string | undefined;
    if (!this.rows.some((row) => row.subjectId === subjectId && row.isCurrent)) {
      this.tombstones += 1;
      tombstone = `00000000-0000-4000-8000-${String(this.tombstones).padStart(12, '0')}`;
      this.rows.push({
        subjectId,
        keyId: tombstone,
        isCurrent: true,
        wrapped: null,
        escrow: null,
        destroyedAt: new Date(0),
        lostAt: null,
      });
    }
    const keyIds: string[] = [];
    this.rows = this.rows.map((row) => {
      if (row.subjectId !== subjectId || row.destroyedAt !== null) {
        return row;
      }
      keyIds.push(row.keyId);
      return { ...row, wrapped: null, escrow: null, destroyedAt: new Date(0), lostAt: null };
    });
    if (keyIds.length > 0) {
      return Promise.resolve({ outcome: 'destroyed', keyIds });
    }
    return Promise.resolve(
      tombstone === undefined
        ? { outcome: 'already_destroyed', keyIds: [] }
        : { outcome: 'tombstoned_without_key', keyIds: [tombstone] },
    );
  }
}

/** The organisation the stubbed transaction is scoped to, unless a test says otherwise. */
export const HOLDER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/**
 * A transaction stub whose only job is to answer which tenant and holder are bound. `null` models
 * a caller that did not bind it. The fake store does not model row security between holders.
 */
export function transactionForTenant(
  tenantId: string | null,
  holderId: string | null = HOLDER,
): TenantTransaction {
  return createStub<TenantTransaction>({
    execute: () => Promise.resolve({ rows: [{ tenant_id: tenantId, holder_id: holderId }] }),
  });
}
