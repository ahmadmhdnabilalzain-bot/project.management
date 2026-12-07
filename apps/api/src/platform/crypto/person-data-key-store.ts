import { and, eq, isNull, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { personDataKey } from './person-data-key.schema.js';

/** One stored key. `wrapped` is null exactly when the key was destroyed. */
export interface StoredDataKey {
  readonly subjectId: string;
  readonly keyId: string;
  readonly wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array } | null;
  readonly destroyedAt: Date | null;
}

export interface NewDataKey {
  readonly subjectId: string;
  readonly wrappingKeyId: string;
  readonly wrappedBytes: Uint8Array;
}

/**
 * Persistence of person data keys. Every method takes the caller's transaction and never opens
 * one (the tenant comes from the transaction setting, ruling R-tenancy, and RLS confines every
 * statement to it). The interface exists so `PersonDataKeys` is tested without a database.
 */
export interface PersonDataKeyStore {
  findBySubject(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null>;
  findByKeyId(tx: TenantTransaction, keyId: string): Promise<StoredDataKey | null>;
  /** Inserts, or does nothing when the person already has a row (a concurrent first use). Returns whether it inserted. */
  insertIfAbsent(tx: TenantTransaction, key: NewDataKey): Promise<boolean>;
  /** Tombstones a live key. Returns false when there was no live key to destroy. */
  destroy(tx: TenantTransaction, subjectId: string): Promise<boolean>;
}

type Row = typeof personDataKey.$inferSelect;

function toStored(row: Row): StoredDataKey {
  const wrapped =
    row.wrappedKey !== null && row.wrappingKeyId !== null
      ? { wrappingKeyId: row.wrappingKeyId, bytes: row.wrappedKey }
      : null;
  return { subjectId: row.subjectId, keyId: row.keyId, wrapped, destroyedAt: row.destroyedAt };
}

export class DrizzlePersonDataKeyStore implements PersonDataKeyStore {
  async findBySubject(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null> {
    const [row] = await tx
      .select()
      .from(personDataKey)
      .where(eq(personDataKey.subjectId, subjectId))
      .limit(1);
    return row === undefined ? null : toStored(row);
  }

  async findByKeyId(tx: TenantTransaction, keyId: string): Promise<StoredDataKey | null> {
    const [row] = await tx
      .select()
      .from(personDataKey)
      .where(eq(personDataKey.keyId, keyId))
      .limit(1);
    return row === undefined ? null : toStored(row);
  }

  async insertIfAbsent(tx: TenantTransaction, key: NewDataKey): Promise<boolean> {
    const inserted = await tx
      .insert(personDataKey)
      .values({
        tenantId: sql`${currentTenantId}`,
        subjectId: key.subjectId,
        wrappingKeyId: key.wrappingKeyId,
        wrappedKey: key.wrappedBytes,
      })
      .onConflictDoNothing({ target: [personDataKey.tenantId, personDataKey.subjectId] })
      .returning({ keyId: personDataKey.keyId });
    return inserted.length > 0;
  }

  async destroy(tx: TenantTransaction, subjectId: string): Promise<boolean> {
    const destroyed = await tx
      .update(personDataKey)
      .set({ wrappedKey: null, wrappingKeyId: null, destroyedAt: sql`now()` })
      .where(and(eq(personDataKey.subjectId, subjectId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    return destroyed.length > 0;
  }
}
