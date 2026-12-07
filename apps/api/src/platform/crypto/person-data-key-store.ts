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
  /**
   * Tombstones the person's key in one step, whatever its state: a live key is destroyed, a
   * person who never had a key gets a tombstone row (so no key can be created for them later),
   * an already destroyed key is left alone. `keyId` is the tombstoned row's id, null when none
   * was touched.
   */
  destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyResult>;
}

export type DestroyOutcome = 'destroyed' | 'tombstoned_without_key' | 'already_destroyed';
export interface DestroyResult {
  readonly outcome: DestroyOutcome;
  readonly keyId: string | null;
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

  async destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyResult> {
    // First claim the row as a tombstone. If the person has no row, this is the erasure; if one
    // exists (live or not), or a concurrent first use holds it, the insert waits and does nothing.
    const created = await tx
      .insert(personDataKey)
      .values({ tenantId: sql`${currentTenantId}`, subjectId, destroyedAt: sql`now()` })
      .onConflictDoNothing({ target: [personDataKey.tenantId, personDataKey.subjectId] })
      .returning({ keyId: personDataKey.keyId });
    if (created[0] !== undefined) {
      return { outcome: 'tombstoned_without_key', keyId: created[0].keyId };
    }
    const destroyed = await tx
      .update(personDataKey)
      .set({ wrappedKey: null, wrappingKeyId: null, destroyedAt: sql`now()` })
      .where(and(eq(personDataKey.subjectId, subjectId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    return destroyed[0] === undefined
      ? { outcome: 'already_destroyed', keyId: null }
      : { outcome: 'destroyed', keyId: destroyed[0].keyId };
  }
}
