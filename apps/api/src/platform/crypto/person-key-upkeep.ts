/**
 * What an operator or an installation job does to person keys: rotation of the master key, escrow
 * copies, recovery, marking a key lost and proving the key store. Every method works in one holder's
 * scope, as the record-facing service does.
 */
import type { TenantTransaction } from '../database/tenant-transaction.js';
import {
  CRYPTO_ERROR_REASONS,
  CryptoError,
  type CryptoErrorReason,
  KEY_DOES_NOT_OPEN,
} from './crypto.errors.js';
import type { EscrowPrivateKey, EscrowSealer } from './escrow.js';
import type { StoredDataKey } from './person-data-key-store.js';
import { PersonDataKeys } from './person-data-keys.js';
import { boundScope, parseSubjectId, wipe, wrapContext } from './person-key-material.js';

/** What a check of the key store has found so far, across holders. */
export interface WrappingKeySamples {
  opened: number;
  readonly failed: { readonly keyId: string; readonly reason: CryptoErrorReason }[];
}

/** By wrapping key id. */
export type WrappingKeyProof = Map<string, WrappingKeySamples>;

export interface Recovered {
  /** Keys wrapped under the store from their escrow copies. */
  readonly recovered: number;
  /** Keys that already opened and were left alone. */
  readonly alreadyOpen: number;
  /** Keys marked lost that still cannot be recovered. */
  readonly lost: number;
  /** Key ids, never people, that do not open and whose escrow copy is missing or damaged. */
  readonly left: readonly string[];
}

export class PersonKeyUpkeep extends PersonDataKeys {
  /**
   * Master-key rotation: re-wraps every live version of the person under the provider's current
   * wrapping key. Returns how many keys moved (0 when all were already current). Idempotent, and
   * safe to run lazily, for example the first time a person's data is touched after a rotation.
   */
  async rewrap(tx: TenantTransaction, subjectId: string): Promise<number> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    let moved = 0;
    for (const stored of await this.store.listLive(tx, subject)) {
      if (stored.wrapped === null || stored.lostAt !== null) {
        continue;
      }
      const rewrapped = await this.keyPort.rewrapDataKey(
        stored.wrapped,
        wrapContext(tenantId, subject, stored.keyId),
      );
      if (rewrapped.wrappingKeyId === stored.wrapped.wrappingKeyId) {
        continue;
      }
      if (await this.store.updateWrapped(tx, stored.keyId, rewrapped)) {
        moved += 1;
        this.logger.info(
          {
            subjectId: subject,
            keyId: stored.keyId,
            fromWrappingKeyId: stored.wrapped.wrappingKeyId,
            toWrappingKeyId: rewrapped.wrappingKeyId,
          },
          'Person data key re-wrapped',
        );
      }
    }
    return moved;
  }

  /**
   * Gives every live key of the person an intact copy for the current escrow key: for keys made
   * before the installation had one, after a new ceremony, and in place of a damaged copy. A copy
   * that names the current key is verified, not trusted. Returns how many copies were written.
   */
  async addEscrowCopies(tx: TenantTransaction, subjectId: string): Promise<number> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    const escrow = this.requireEscrow();
    let written = 0;
    for (const stored of await this.store.listLive(tx, subject)) {
      const context = wrapContext(tenantId, subject, stored.keyId);
      const intact = stored.escrow !== null && escrow.verifies(stored.escrow, context);
      if (intact || stored.lostAt !== null) {
        continue;
      }
      const key = await this.unwrap(stored, tenantId);
      try {
        const copy = escrow.wrap(key.keyMaterial, context);
        written += (await this.store.updateEscrow(tx, stored.keyId, copy)) ? 1 : 0;
      } finally {
        wipe(key);
      }
    }
    return written;
  }

  /** The holder's people with a live key, by id, after `after`. */
  async subjects(
    tx: TenantTransaction,
    after: string | null,
    limit: number,
  ): Promise<readonly string[]> {
    await boundScope(tx);
    return this.store.listSubjects(tx, after, limit);
  }

  /**
   * Recovery after the key store is lost: opens each escrow copy with the rebuilt private key and
   * wraps the same data key under the (new) store. No ciphertext changes. A key that already opens
   * is left alone, so a run against a working store moves nothing. A key whose copy is missing or
   * does not open is named in `left`, so that one bad row does not keep everyone else's data
   * closed. A key marked lost is tried like any other and loses its mark when it opens. A store
   * failure ends the whole call.
   */
  async recover(
    tx: TenantTransaction,
    subjectId: string,
    escrowKey: EscrowPrivateKey,
  ): Promise<Recovered> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    let recovered = 0;
    let alreadyOpen = 0;
    let stillLost = 0;
    const left: string[] = [];
    for (const stored of await this.store.listLive(tx, subject)) {
      if (stored.wrapped !== null && (await this.opens(stored, tenantId))) {
        // The mark no longer holds: writing the same bytes clears it.
        if (stored.lostAt !== null)
          await this.store.updateWrapped(tx, stored.keyId, stored.wrapped);
        alreadyOpen += 1;
        continue;
      }
      const context = wrapContext(tenantId, subject, stored.keyId);
      const keyMaterial = openCopy(escrowKey, stored, context);
      if (keyMaterial === null) {
        if (stored.lostAt === null) left.push(stored.keyId);
        else stillLost += 1;
        continue;
      }
      try {
        const wrapped = await this.keyPort.wrapDataKey(keyMaterial, context);
        recovered += (await this.store.updateWrapped(tx, stored.keyId, wrapped)) ? 1 : 0;
      } finally {
        keyMaterial.fill(0);
      }
    }
    return { recovered, alreadyOpen, lost: stillLost, left };
  }

  /**
   * Marks one key, held by the bound organisation, as one nothing can open. Refuses a key that
   * opens. Returns false when the holder has no such live, unmarked key. The caller first proves
   * that this is the installation's store (`markKeyLost`) and writes the audit event.
   */
  async markLost(
    tx: TenantTransaction,
    keyId: string,
    reason: string,
    { versionGone = false }: { readonly versionGone?: boolean } = {},
  ): Promise<boolean> {
    const tenantId = await boundScope(tx);
    const stored = await this.store.findByKeyId(tx, keyId);
    if (!stored?.wrapped || stored.lostAt !== null) return false;
    if (await this.opens(stored, tenantId)) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyOpens,
        `Data key ${keyId} opens under this key store, so it is not lost.`,
      );
    }
    if (!versionGone && !(await this.keyPort.holdsWrappingKey(stored.wrapped.wrappingKeyId))) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.wrappingKeyNotInStore,
        `This store does not have ${stored.wrapped.wrappingKeyId}: restore a newer snapshot.`,
      );
    }
    return this.store.markLost(tx, keyId, reason, stored.wrapped.bytes);
  }

  /**
   * Starts a new key version for the person whose current key is the named one and is marked lost
   * (RULINGS §22). Returns the new key id, or null when this call made none: the holder has no such
   * key (unknown, destroyed, not marked, or no longer current), or another run replaced it first.
   * It retires that key and no other, so two runs make one version. The caller writes the audit
   * event in the same transaction.
   */
  async replaceLost(tx: TenantTransaction, keyId: string): Promise<string | null> {
    const tenantId = await boundScope(tx);
    const stored = await this.store.findByKeyId(tx, keyId);
    if (!stored?.wrapped || stored.lostAt === null || !stored.isCurrent) return null;
    const subject = parseSubjectId(stored.subjectId);
    const { keyId: newKeyId, made } = await this.replaceCurrent(tx, tenantId, subject, stored);
    return made ? newKeyId : null;
  }

  /**
   * Removes the lost mark of a key that opens again. Refuses one that does not. Returns false when
   * the holder has no such marked key.
   */
  async unmarkLost(tx: TenantTransaction, keyId: string): Promise<boolean> {
    const tenantId = await boundScope(tx);
    const stored = await this.store.findByKeyId(tx, keyId);
    if (!stored?.wrapped || stored.lostAt === null) return false;
    if (!(await this.opens(stored, tenantId))) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyStillUnreadable,
        `Data key ${keyId} does not open under this key store, so the mark stays.`,
      );
    }
    return this.store.clearLost(tx, keyId);
  }

  /**
   * Opens every one of the holder's sample keys and counts the result per wrapping key. A failure
   * that says nothing about the key (a sealed store, a refused token) is thrown, not counted.
   */
  async proveWrappingKeys(tx: TenantTransaction, proof: WrappingKeyProof): Promise<void> {
    const tenantId = await boundScope(tx);
    for (const stored of await this.store.sampleByWrappingKey(tx)) {
      const id = stored.wrapped?.wrappingKeyId;
      if (id === undefined) continue;
      const samples = proof.get(id) ?? { opened: 0, failed: [] };
      try {
        wipe(await this.unwrap(stored, tenantId));
        samples.opened += 1;
      } catch (error) {
        if (!(error instanceof CryptoError) || !KEY_DOES_NOT_OPEN.has(error.reason)) throw error;
        samples.failed.push({ keyId: stored.keyId, reason: error.reason });
      }
      proof.set(id, samples);
    }
  }

  /** The holder's keys marked as lost. */
  async lostCount(tx: TenantTransaction): Promise<number> {
    await boundScope(tx);
    return this.store.countLost(tx);
  }

  /**
   * Who still has a live key under a wrapping key, in this tenant. A master-key rotation re-wraps
   * these people until the list is empty, and only then may the retired root be dropped. The
   * check cannot run at start-up: no tenant is bound then, so row security shows no key at all.
   */
  async subjectsWrappedBy(
    tx: TenantTransaction,
    wrappingKeyId: string,
    limit = 500,
  ): Promise<readonly string[]> {
    await boundScope(tx);
    return this.store.listSubjectsWrappedBy(tx, wrappingKeyId, limit);
  }

  private async opens(stored: StoredDataKey, tenantId: string): Promise<boolean> {
    try {
      wipe(await this.unwrap({ ...stored, lostAt: null }, tenantId));
      return true;
    } catch (error) {
      if (error instanceof CryptoError && KEY_DOES_NOT_OPEN.has(error.reason)) return false;
      throw error;
    }
  }

  private requireEscrow(): EscrowSealer {
    if (this.escrow === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.providerNotConfigured,
        'No escrow key is configured (CRYPTO_ESCROW_KEY_FILE).',
      );
    }
    return this.escrow;
  }
}

/** The data key behind the row's escrow copy, or null when there is none that opens. */
function openCopy(
  escrowKey: EscrowPrivateKey,
  stored: StoredDataKey,
  context: string,
): Buffer | null {
  if (stored.escrow === null) return null;
  try {
    return escrowKey.unwrap(stored.escrow, context);
  } catch (error) {
    if (error instanceof CryptoError) return null;
    throw error;
  }
}
