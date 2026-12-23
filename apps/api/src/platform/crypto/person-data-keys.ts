import { randomBytes as nodeRandomBytes, randomUUID } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { AES_KEY_BYTES } from './aes-gcm.js';
import type { EscrowSealer } from './escrow.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import type { KeyPort } from './key-port.js';
import type {
  DestroyOutcome,
  PersonDataKeyStore,
  StoredDataKey,
  NewDataKey,
} from './person-data-key-store.js';
import {
  boundScope,
  type DataKey,
  destroyed,
  parseSubjectId,
  unwrapStored,
  wipe,
  wrapContext,
} from './person-key-material.js';

export { type DataKey, wipe };
export type { DestroyOutcome };

export interface PersonDataKeyOptions {
  /** When set, every new key also gets an escrow copy (ADR-0019 D5.2). */
  readonly escrow?: EscrowSealer | null;
  /** Called before a new key is wrapped, and throws to refuse it. */
  readonly beforeNewKey?: () => void;
  /** Test seams. */
  readonly randomBytes?: (size: number) => Uint8Array;
  readonly newKeyId?: () => string;
}

/**
 * Per-person data keys: 32-byte keys, one **current** per person plus earlier **versions**,
 * created lazily on first use, stored wrapped by the {@link KeyPort} and never logged (D-07
 * envelope encryption, signatures design section 5, staff documents design section 3).
 *
 * - **No tenant-level key.** Each person has their own keys, wrapped by the deployment's master
 *   key. Tenant, person and key id are bound in the wrap context, so a wrapped key copied to
 *   another person, tenant or version fails to unwrap. No code destroys keys on tenant offboarding yet:
 *   the offboarding slice must destroy every person row (ADR-0019 D5.3, amendment).
 * - **Tenant and holder from the transaction.** There is no tenant or organisation argument. The
 *   transaction must be opened with `withScope` naming the organisation that holds the person's
 *   records (`partyOrgId`); RLS then shows that organisation its own people's keys and no others.
 * - **Never in the clear at rest.** The plain key exists in memory for one call.
 * - **Two rotations, both lazy (ADR-0019 D5.3).** {@link rotate} starts a new data-key version:
 *   new writes use it, and a value sealed under an older version stays readable (the envelope names
 *   its key) until its owner re-seals it. `PersonKeyUpkeep.rewrap` moves a person's keys to the provider's
 *   current master key after a master-key rotation. Neither re-encrypts any data.
 * - **Crypto-shredding.** {@link destroy} tombstones every version. Everything sealed under them is
 *   unreadable in the live database from then on. A backup taken before still holds the wrapped key
 *   and stays readable until it expires (ADR-0019 D10.4), unless the restore replays the tombstones
 *   before the restored system is opened. An erased person is never handed a new key
 *   (`DATA_KEY_DESTROYED`).
 * - **Records only.** What a person's records need is here. What an operator or a job does to the
 *   keys (rotation of the master key, escrow copies, recovery, proof) is `PersonKeyUpkeep`.
 *
 * No caching in this slice: each `forSubject` or `byKeyId` is one select and one `unwrapDataKey`.
 * A cache needs an invalidation rule on destroy, so it is a separate, measured change (Standards §11).
 */
export class PersonDataKeys {
  protected readonly escrow: EscrowSealer | null;
  private readonly randomBytes: (size: number) => Uint8Array;
  private readonly newKeyId: () => string;
  private readonly beforeNewKey: () => void;

  constructor(
    protected readonly keyPort: KeyPort,
    protected readonly store: PersonDataKeyStore,
    protected readonly logger: Pick<PinoLogger, 'info' | 'debug'>,
    options: PersonDataKeyOptions = {},
  ) {
    this.escrow = options.escrow ?? null;
    this.randomBytes = options.randomBytes ?? nodeRandomBytes;
    this.newKeyId = options.newKeyId ?? randomUUID;
    this.beforeNewKey = options.beforeNewKey ?? (() => undefined);
  }

  /** The person's current key, creating and wrapping the first one on first use. Refuses an erased person. */
  async forSubject(tx: TenantTransaction, subjectId: string): Promise<DataKey> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    const existing = await this.store.findCurrent(tx, subject);
    return this.unwrap(existing ?? (await this.createCurrent(tx, tenantId, subject)), tenantId);
  }

  /**
   * The key an envelope names, current or earlier, of the person the value belongs to.
   * `dataKeyNotFound` for an unknown or other-tenant id, `dataKeySubjectMismatch` for another
   * person's key (its owner's erasure would not cover the value), `dataKeyDestroyed` after shredding.
   */
  async byKeyId(tx: TenantTransaction, keyId: string, subjectId: string): Promise<DataKey> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    const stored = z.uuid().safeParse(keyId).success
      ? await this.store.findByKeyId(tx, keyId)
      : null;
    if (stored === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.dataKeyNotFound,
        `No data key ${keyId} exists in this tenant.`,
      );
    }
    if (stored.subjectId.toLowerCase() !== subject) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.dataKeySubjectMismatch,
        `Data key ${keyId} does not belong to the person the value is read for.`,
      );
    }
    return this.unwrap(stored, tenantId);
  }

  /**
   * Data-key rotation: the current key becomes an earlier version and a new current key is created.
   * Returns the new current key id. A person with no key yet just gets their first one. Refuses an
   * erased person. Two concurrent rotations end with one new key, not two.
   *
   * A current key marked lost is retired like any other (RULINGS §22): its row stays, and what it
   * sealed still answers `DATA_KEY_LOST`. The key command that asks for this writes the audit
   * event (`markKeyLost`); `forSubject` never replaces a lost key by itself.
   */
  async rotate(tx: TenantTransaction, subjectId: string): Promise<{ readonly keyId: string }> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    const current = await this.store.findCurrent(tx, subject);
    if (current === null) {
      return { keyId: (await this.createCurrent(tx, tenantId, subject)).keyId };
    }
    return { keyId: (await this.replaceCurrent(tx, tenantId, subject, current)).keyId };
  }

  /**
   * Retires `current` for a new version. `made` is false when another transaction retired it first:
   * the key id is then the one that transaction left current.
   */
  protected async replaceCurrent(
    tx: TenantTransaction,
    tenantId: string,
    subject: string,
    current: StoredDataKey,
  ): Promise<{ readonly keyId: string; readonly made: boolean }> {
    if (current.wrapped === null) {
      throw destroyed(current.keyId);
    }
    // Wrap before retiring: if the key service fails, a caller that carries on and commits still
    // leaves the person with a current key.
    const next = await this.wrapNewKey(tenantId, subject);
    const retired = await this.store.retireCurrent(tx, subject, current.keyId);
    if (retired === null) {
      // A concurrent rotation retired it first and holds the new current key: use that one.
      const winner = await this.store.findCurrent(tx, subject);
      if (winner === null) {
        throw new CryptoError(
          CRYPTO_ERROR_REASONS.storageInvariant,
          'A concurrent rotation left the person without a current data key.',
        );
      }
      if (winner.wrapped === null) {
        throw destroyed(winner.keyId);
      }
      return { keyId: winner.keyId, made: false };
    }
    const created = await this.insertCurrent(tx, next);
    this.logger.info(
      {
        subjectId: subject,
        retiredKeyId: retired.keyId,
        keyId: created.keyId,
        ...(retired.lostAt !== null && { retiredAsLost: true }),
      },
      'Person data key rotated',
    );
    return { keyId: created.keyId, made: true };
  }

  /**
   * Crypto-shredding for PDPL erasure: destroys every version of the person's wrapped key held by
   * the bound organisation. A person with keys at two holders is erased once for each.
   * Idempotent, and fail-closed: a person who has no key yet gets a tombstone, so a later or
   * concurrent first use cannot give an erased person a fresh key. The caller writes the
   * erasure-ledger record and the audit event in the same transaction (ADR-0019 D10).
   */
  async destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyOutcome> {
    const subject = parseSubjectId(subjectId);
    await boundScope(tx);
    const { outcome, keyIds } = await this.store.destroy(tx, subject);
    if (outcome !== 'already_destroyed') {
      this.logger.info({ keyIds, subjectId: subject, outcome }, 'Person data key destroyed');
    }
    return outcome;
  }

  private async createCurrent(
    tx: TenantTransaction,
    tenantId: string,
    subjectId: string,
  ): Promise<StoredDataKey> {
    return this.insertCurrent(tx, await this.wrapNewKey(tenantId, subjectId));
  }

  /** A new data key, wrapped and not yet stored. The plain key material does not outlive the call. */
  private async wrapNewKey(tenantId: string, subjectId: string): Promise<NewDataKey> {
    this.beforeNewKey();
    const keyMaterial = new Uint8Array(this.randomBytes(AES_KEY_BYTES));
    const keyId = this.newKeyId();
    try {
      const context = wrapContext(tenantId, subjectId, keyId);
      const wrapped = await this.keyPort.wrapDataKey(keyMaterial, context);
      return {
        escrow: this.escrow?.wrap(keyMaterial, context) ?? null,
        subjectId,
        keyId,
        wrappingKeyId: wrapped.wrappingKeyId,
        wrappedBytes: wrapped.bytes,
      };
    } finally {
      keyMaterial.fill(0);
    }
  }

  private async insertCurrent(tx: TenantTransaction, key: NewDataKey): Promise<StoredDataKey> {
    const inserted = await this.store.insertCurrentIfAbsent(tx, key);
    // A concurrent first use may have won the insert: use its row and drop ours.
    const stored = await this.store.findCurrent(tx, key.subjectId);
    if (stored === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.storageInvariant,
        'A data key was inserted but cannot be read back.',
      );
    }
    if (inserted) {
      this.logger.info(
        { keyId: key.keyId, subjectId: key.subjectId, wrappingKeyId: key.wrappingKeyId },
        'Person data key created',
      );
    }
    return stored;
  }

  protected unwrap(stored: StoredDataKey, tenantId: string): Promise<DataKey> {
    return unwrapStored(this.keyPort, stored, tenantId);
  }
}
