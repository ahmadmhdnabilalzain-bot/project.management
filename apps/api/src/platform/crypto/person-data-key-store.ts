import { and, asc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { currentPartyOrgId } from '../database/schema/current-scope.js';
import { currentTenantId } from '../database/schema/current-tenant.js';
import type { EscrowCopy } from './escrow.js';
import { personDataKey } from './person-data-key.schema.js';

/** One stored key version. `wrapped` is null exactly when the key was destroyed. */
export interface StoredDataKey {
  readonly subjectId: string;
  readonly keyId: string;
  readonly isCurrent: boolean;
  readonly wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array } | null;
  readonly escrow: EscrowCopy | null;
  readonly destroyedAt: Date | null;
  /** Set when an operator marked the key as one nothing can open. */
  readonly lostAt: Date | null;
}

export interface NewDataKey {
  readonly subjectId: string;
  readonly keyId: string;
  readonly wrappingKeyId: string;
  readonly wrappedBytes: Uint8Array;
  readonly escrow: EscrowCopy | null;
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
 *
 * Invariant: a person with a live key has a current row. `PersonDataKeys.rotate` guarantees it, by
 * wrapping the new key before it retires the old one and inserting it in the same transaction; no
 * other code calls `retireCurrent`. The database does not enforce it, so `destroy` does not rely on it.
 */
export interface PersonDataKeyStore {
  /** The person's current key row (live or tombstoned), or null when the person has none. */
  findCurrent(tx: TenantTransaction, subjectId: string): Promise<StoredDataKey | null>;
  findByKeyId(tx: TenantTransaction, keyId: string): Promise<StoredDataKey | null>;
  /** Every live (not destroyed) version of the person, oldest first. */
  listLive(tx: TenantTransaction, subjectId: string): Promise<readonly StoredDataKey[]>;
  /** Inserts a new current key, or does nothing when the person already has one. Returns whether it inserted. */
  insertCurrentIfAbsent(tx: TenantTransaction, key: NewDataKey): Promise<boolean>;
  /** Marks the named live current key as no longer current, returning it. Null when it is not the current key any more. */
  retireCurrent(
    tx: TenantTransaction,
    subjectId: string,
    keyId: string,
  ): Promise<StoredDataKey | null>;
  /** People who still have a live key under the wrapping key, in this tenant: the re-wrap work list. */
  listSubjectsWrappedBy(
    tx: TenantTransaction,
    wrappingKeyId: string,
    limit: number,
  ): Promise<readonly string[]>;
  /**
   * Replaces the wrapped bytes of a live key and clears its lost mark, since new bytes open.
   * Returns false when the key is destroyed or unknown.
   */
  updateWrapped(
    tx: TenantTransaction,
    keyId: string,
    wrapped: { readonly wrappingKeyId: string; readonly bytes: Uint8Array },
  ): Promise<boolean>;
  /** Adds or replaces the escrow copy of a live key. False when the key is destroyed or unknown. */
  updateEscrow(tx: TenantTransaction, keyId: string, escrow: EscrowCopy): Promise<boolean>;
  /** People with a live key, by id, after `after`: the work list of backfill and recovery. */
  listSubjects(
    tx: TenantTransaction,
    after: string | null,
    limit: number,
  ): Promise<readonly string[]>;
  /**
   * Marks a live key as lost. False when it is destroyed, unknown, already marked, or no longer
   * holds `wrapped`: a recovery may have just written bytes that open.
   */
  markLost(
    tx: TenantTransaction,
    keyId: string,
    reason: string,
    wrapped: Uint8Array,
  ): Promise<boolean>;
  /** Removes the lost mark. False when the key is destroyed, unknown or not marked. */
  clearLost(tx: TenantTransaction, keyId: string): Promise<boolean>;
  /** How many live keys are marked as lost. */
  countLost(tx: TenantTransaction): Promise<number>;
  /**
   * Up to {@link SAMPLES_PER_WRAPPING_KEY} live keys, not marked lost, for each wrapping key in
   * use: what a check of the key store has to open.
   */
  sampleByWrappingKey(tx: TenantTransaction): Promise<readonly StoredDataKey[]>;
  /**
   * Tombstones every version of the person in one step: every live key is destroyed, a person with
   * no current row gets a tombstone row (so no key can be created for them later), destroyed keys
   * are left alone. `tombstoned_without_key` means there was no live key to destroy.
   */
  destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyResult>;
}

/** One damaged row must not read as a lost wrapping key, so a check has more than one to try. */
export const SAMPLES_PER_WRAPPING_KEY = 5;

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
    escrow:
      row.escrowWrappedKey !== null && row.escrowKeyId !== null
        ? { escrowKeyId: row.escrowKeyId, bytes: row.escrowWrappedKey }
        : null,
    destroyedAt: row.destroyedAt,
    lostAt: row.lostAt,
  };
}

/** The partial unique index "one current key per person and holder". */
const CURRENT_TARGET = {
  target: [personDataKey.tenantId, personDataKey.ownerOrgId, personDataKey.subjectId],
  where: sql`${personDataKey.isCurrent}`,
};

/**
 * Serialises, per person, everything that can add or remove a live key, until the transaction
 * ends. Row locks cannot do it: erasure must also stop a row that does not exist yet (a rotation's
 * new version), which no statement of the erasure would otherwise wait for.
 */
async function lockSubject(tx: TenantTransaction, subjectId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('pm.person-data-key:' || ${currentTenantId}::text || ':' || ${subjectId}::text, 0))`,
  );
}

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
    await lockSubject(tx, key.subjectId);
    const inserted = await tx
      .insert(personDataKey)
      .values({
        tenantId: sql`${currentTenantId}`,
        ownerOrgId: sql`${currentPartyOrgId}`,
        subjectId: key.subjectId,
        keyId: key.keyId,
        wrappingKeyId: key.wrappingKeyId,
        wrappedKey: key.wrappedBytes,
        escrowKeyId: key.escrow?.escrowKeyId,
        escrowWrappedKey: key.escrow?.bytes,
      })
      .onConflictDoNothing(CURRENT_TARGET)
      .returning({ keyId: personDataKey.keyId });
    return inserted.length > 0;
  }

  async retireCurrent(
    tx: TenantTransaction,
    subjectId: string,
    keyId: string,
  ): Promise<StoredDataKey | null> {
    await lockSubject(tx, subjectId);
    const [row] = await tx
      .update(personDataKey)
      .set({ isCurrent: false })
      .where(
        and(
          eq(personDataKey.subjectId, subjectId),
          // The key the caller saw: after waiting for the lock, a concurrent rotation's new key
          // must not be retired too.
          eq(personDataKey.keyId, keyId),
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
      .set({
        wrappedKey: wrapped.bytes,
        wrappingKeyId: wrapped.wrappingKeyId,
        lostAt: null,
        lostReason: null,
      })
      .where(and(eq(personDataKey.keyId, keyId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    return updated.length > 0;
  }

  async updateEscrow(tx: TenantTransaction, keyId: string, escrow: EscrowCopy): Promise<boolean> {
    const updated = await tx
      .update(personDataKey)
      .set({ escrowKeyId: escrow.escrowKeyId, escrowWrappedKey: escrow.bytes })
      .where(and(eq(personDataKey.keyId, keyId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    return updated.length > 0;
  }

  async listSubjects(
    tx: TenantTransaction,
    after: string | null,
    limit: number,
  ): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ subjectId: personDataKey.subjectId })
      .from(personDataKey)
      .where(
        and(
          isNull(personDataKey.destroyedAt),
          after === null ? undefined : gt(personDataKey.subjectId, after),
        ),
      )
      .orderBy(asc(personDataKey.subjectId))
      .limit(limit);
    return rows.map((row) => row.subjectId);
  }

  async markLost(
    tx: TenantTransaction,
    keyId: string,
    reason: string,
    wrapped: Uint8Array,
  ): Promise<boolean> {
    const marked = await tx
      .update(personDataKey)
      .set({ lostAt: sql`now()`, lostReason: reason })
      .where(
        and(
          eq(personDataKey.keyId, keyId),
          eq(personDataKey.wrappedKey, wrapped),
          isNull(personDataKey.destroyedAt),
          isNull(personDataKey.lostAt),
        ),
      )
      .returning({ keyId: personDataKey.keyId });
    return marked.length > 0;
  }

  async clearLost(tx: TenantTransaction, keyId: string): Promise<boolean> {
    const cleared = await tx
      .update(personDataKey)
      .set({ lostAt: null, lostReason: null })
      .where(
        and(
          eq(personDataKey.keyId, keyId),
          isNull(personDataKey.destroyedAt),
          isNotNull(personDataKey.lostAt),
        ),
      )
      .returning({ keyId: personDataKey.keyId });
    return cleared.length > 0;
  }

  async countLost(tx: TenantTransaction): Promise<number> {
    return tx.$count(
      personDataKey,
      and(isNull(personDataKey.destroyedAt), isNotNull(personDataKey.lostAt)),
    );
  }

  async sampleByWrappingKey(tx: TenantTransaction): Promise<readonly StoredDataKey[]> {
    const rows = await tx
      .select()
      .from(personDataKey)
      .where(
        sql`${personDataKey.keyId} in (
          select ranked.key_id from (
            select key_id, row_number() over (partition by wrapping_key_id order by key_id) as n
              from person_data_key
             where destroyed_at is null and lost_at is null
          ) as ranked
          where ranked.n <= ${SAMPLES_PER_WRAPPING_KEY})`,
      );
    return rows.map(toStored);
  }

  async listSubjectsWrappedBy(
    tx: TenantTransaction,
    wrappingKeyId: string,
    limit: number,
  ): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ subjectId: personDataKey.subjectId })
      .from(personDataKey)
      .where(and(eq(personDataKey.wrappingKeyId, wrappingKeyId), isNull(personDataKey.lostAt)))
      .orderBy(asc(personDataKey.subjectId))
      .limit(limit);
    return rows.map((row) => row.subjectId);
  }

  async destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyResult> {
    await lockSubject(tx, subjectId);
    // Claim the current row as a tombstone when the person has none. If one exists (live or not),
    // or a concurrent first use holds it, the insert waits and does nothing.
    const [tombstone] = await tx
      .insert(personDataKey)
      .values({
        tenantId: sql`${currentTenantId}`,
        ownerOrgId: sql`${currentPartyOrgId}`,
        subjectId,
        destroyedAt: sql`now()`,
      })
      .onConflictDoNothing(CURRENT_TARGET)
      .returning({ keyId: personDataKey.keyId });
    // Always, whatever the insert did: a live earlier version must not survive an erasure.
    const destroyed = await tx
      .update(personDataKey)
      .set({
        wrappedKey: null,
        wrappingKeyId: null,
        escrowKeyId: null,
        escrowWrappedKey: null,
        lostAt: null,
        lostReason: null,
        destroyedAt: sql`now()`,
      })
      .where(and(eq(personDataKey.subjectId, subjectId), isNull(personDataKey.destroyedAt)))
      .returning({ keyId: personDataKey.keyId });
    if (destroyed.length > 0) {
      return { outcome: 'destroyed', keyIds: destroyed.map((row) => row.keyId) };
    }
    return tombstone === undefined
      ? { outcome: 'already_destroyed', keyIds: [] }
      : { outcome: 'tombstoned_without_key', keyIds: [tombstone.keyId] };
  }
}
