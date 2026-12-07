import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { personDataKey } from './person-data-key.schema.js';

/** One stored key version. `wrapped` is null exactly when the key was destroyed. */
export interface StoredDataKey {
  readonly subjectId: string;
  readonly keyId: string;
  readonly isCurrent: boolean;
  readonly wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array } | null;
  readonly destroyedAt: Date | null;
}

export interface NewDataKey {
  readonly subjectId: string;
  readonly keyId: string;
  readonly wrappingKeyId: string;
  readonly wrappedBytes: Uint8Array;
}

export type DestroyOutcome = 'destroyed' | 'tombstoned_without_key' | 'already_destroyed';
export interface DestroyResult {
  readonly outcome: DestroyOutcome;
  /** The key ids tombstoned by this call (every live version, or the new tombstone row). */
  readonly keyIds: readonly string[];
}

/**
 * Persistence of person data keys. Every method takes the caller's transaction and never opens
 * one (the tenant comes from the transaction setting, and RLS confines every statement to it).
 * The interface exists so `PersonDataKeys` is tested without a database.
 */
export interface PersonDataKeyStore {
  /** The person's current key row (live or tombstoned), or null when the person has none. */
  findCurrent(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null>;
  findByKeyId(tx: TenantTransaction, keyId: string): Promise<StoredDataKey | null>;
  /** Every live (not destroyed) version of the person, oldest first. */
  listLive(tx: TenantTransaction, subjectId: string): Promise<readonly StoredDataKey[]>;
  /** Inserts a new current key, or does nothing when the person already has one. Returns whether it inserted. */
  insertCurrentIfAbsent(tx: TenantTransaction, key: NewDataKey): Promise<boolean>;
  /** Marks the person's live current key as no longer current, returning it. Null when there is none to retire (or a concurrent rotation did). */
  retireCurrent(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null>;
  /** Replaces the wrapped bytes of a live key. Returns false when the key is destroyed or unknown. */
  updateWrapped(
    tx: TenantTransaction,
    keyId: string,
    wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array },
  ): Promise<boolean>;
  /**
   * Tombstones every version of the person in one step: live keys are destroyed, a person who never
   * had a key gets a tombstone row (so no key can be created for them later), destroyed keys are
   * left alone.
   */
  destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyResult>;
}

type Row = typeof personDataKey.$inferSelect;

function toStored(row: Row): StoredDataKey {
  const wrapped =
    row.wrappedKey !== null && row.wrappingKeyId !== null
      ? { wrappingKeyId: row.wrappingKeyId, bytes: row.wrappedKey }
      : null;
  return {
    subjectId: row.subjectId,
    keyId: row.keyId,
    isCurrent: row.isCurrent,
    wrapped,
    destroyedAt: row.destroyedAt,
  };
}

/** The partial unique index "one current key per person": `ON CONFLICT (tenant_id, subject_id) WHERE is_current`. */
const CURRENT_TARGET = {
  target: [personDataKey.tenantId, personDataKey.subjectId],
  where: sql`${personDataKey.isCurrent}`,
};

export class DrizzlePersonDataKeyStore implements PersonDataKeyStore {
  async findCurrent(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null> {
    const [row] = await tx
      .select()
      .from(personDataKey)
      .where(and(eq(personDataKey.subjectId, subjectId), eq(personDataKey.isCurrent, true)))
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

  async listLive(tx: TenantTransaction, subjectId: string): Promise<readonly StoredDataKey[]> {
    const rows = await tx
      .select()
      .from(personDataKey)
      .where(and(eq(personDataKey.subjectId, subjectId), isNull(personDataKey.destroyedAt)))
      .orderBy(asc(personDataKey.createdAt), asc(personDataKey.keyId));
    return rows.map(toStored);
  }

  async insertCurrentIfAbsent(tx: TenantTransaction, key: NewDataKey): Promise<boolean> {
    const inserted = await tx
      .insert(personDataKey)
      .values({
        tenantId: sql`${currentTenantId}`,
        subjectId: key.subjectId,
        keyId: key.keyId,
        wrappingKeyId: key.wrappingKeyId,
        wrappedKey: key.wrappedBytes,
      })
      .onConflictDoNothing(CURRENT_TARGET)
      .returning({ keyId: personDataKey.keyId });
    return inserted.length > 0;
  }

  async retireCurrent(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null> {
    const [row] = await tx
      .update(personDataKey)
      .set({ isCurrent: false })
      .where(
        and(
          eq(personDataKey.subjectId, subjectId),
          eq(personDataKey.isCurrent, true),
          isNull(personDataKey.destroyedAt),
        ),
      )
      .returning();
    return row === undefined ? null : toStored(row);
  }

  async updateWrapped(
    tx: TenantTransaction,
    keyId: string,
    wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array },
  ): Promise<boolean> {
    const updated = await tx
      .update(personDataKey)
      .set({ wrappedKey: wrapped.bytes, wrappingKeyId: wrapped.wrappingKeyId })
      .where(and(eq(personDataKey.keyId, keyId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    return updated.length > 0;
  }

  async destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyResult> {
    // First claim the current row as a tombstone. If the person has no current row, this is the
    // erasure; if one exists (live or not), or a concurrent first use holds it, the insert waits
    // and does nothing.
    const created = await tx
      .insert(personDataKey)
      .values({ tenantId: sql`${currentTenantId}`, subjectId, destroyedAt: sql`now()` })
      .onConflictDoNothing(CURRENT_TARGET)
      .returning({ keyId: personDataKey.keyId });
    if (created[0] !== undefined) {
      return { outcome: 'tombstoned_without_key', keyIds: [created[0].keyId] };
    }
    const destroyed = await tx
      .update(personDataKey)
      .set({ wrappedKey: null, wrappingKeyId: null, destroyedAt: sql`now()` })
      .where(and(eq(personDataKey.subjectId, subjectId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    return destroyed.length === 0
      ? { outcome: 'already_destroyed', keyIds: [] }
      : { outcome: 'destroyed', keyIds: destroyed.map((row) => row.keyId) };
  }
}
