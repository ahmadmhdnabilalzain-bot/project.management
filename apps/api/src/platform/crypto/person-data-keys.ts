import { randomBytes as nodeRandomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { AES_KEY_BYTES } from './aes-gcm.js';
import type { EscrowPrivateKey, EscrowSealer } from './escrow.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import type { KeyPort } from './key-port.js';
import type {
  DestroyOutcome,
  PersonDataKeyStore,
  StoredDataKey,
  NewDataKey,
} from './person-data-key-store.js';

/** A plain data key in memory. Hold it only as long as one operation needs it, then call `wipe()`. */
export interface DataKey {
  readonly keyId: string;
  /** Whose key it is. Sealing binds both into the field's authenticated data. */
  readonly tenantId: string;
  readonly subjectId: string;
  readonly keyMaterial: Uint8Array;
}

export type { DestroyOutcome };

export interface PersonDataKeyOptions {
  /** When set, every new key also gets an escrow copy (ADR-0019 D5.2). */
  readonly escrow?: EscrowSealer | null;
  /** Test seams. */
  readonly randomBytes?: (size: number) => Uint8Array;
  readonly newKeyId?: () => string;
}

const subjectIdSchema = z.uuid();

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
 *   its key) until its owner re-seals it. {@link rewrap} moves a person's keys to the provider's
 *   current master key after a master-key rotation. Neither re-encrypts any data.
 * - **Crypto-shredding.** {@link destroy} tombstones every version. Everything sealed under them is
 *   unreadable in the live database from then on. A backup taken before still holds the wrapped key
 *   and stays readable until it expires (ADR-0019 D10.4), unless the restore replays the tombstones
 *   before the restored system is opened. An erased person is never handed a new key
 *   (`DATA_KEY_DESTROYED`).
 *
 * No caching in this slice: each `forSubject` or `byKeyId` is one select and one `unwrapDataKey`.
 * A cache needs an invalidation rule on destroy, so it is a separate, measured change (Standards §11).
 */
export class PersonDataKeys {
  private readonly escrow: EscrowSealer | null;
  private readonly randomBytes: (size: number) => Uint8Array;
  private readonly newKeyId: () => string;

  constructor(
    private readonly keyPort: KeyPort,
    private readonly store: PersonDataKeyStore,
    private readonly logger: Pick<PinoLogger, 'info' | 'debug'>,
    options: PersonDataKeyOptions = {},
  ) {
    this.escrow = options.escrow ?? null;
    this.randomBytes = options.randomBytes ?? nodeRandomBytes;
    this.newKeyId = options.newKeyId ?? randomUUID;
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
   */
  async rotate(tx: TenantTransaction, subjectId: string): Promise<{ readonly keyId: string }> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    const current = await this.store.findCurrent(tx, subject);
    if (current === null) {
      return { keyId: (await this.createCurrent(tx, tenantId, subject)).keyId };
    }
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
      return { keyId: winner.keyId };
    }
    const created = await this.insertCurrent(tx, next);
    this.logger.info(
      { subjectId: subject, retiredKeyId: retired.keyId, keyId: created.keyId },
      'Person data key rotated',
    );
    return { keyId: created.keyId };
  }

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
      if (stored.wrapped === null) {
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
      if (stored.escrow !== null && escrow.verifies(stored.escrow, context)) {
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
   * wraps the same data key under the (new) store. No ciphertext changes. A key whose copy is
   * missing or does not open is left as it is and named in `left`, so that one bad row does not
   * keep everyone else's data closed. A store failure still ends the whole call.
   */
  async recover(
    tx: TenantTransaction,
    subjectId: string,
    escrowKey: EscrowPrivateKey,
  ): Promise<{ readonly recovered: number; readonly left: readonly string[] }> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundScope(tx);
    let recovered = 0;
    const left: string[] = [];
    for (const stored of await this.store.listLive(tx, subject)) {
      const context = wrapContext(tenantId, subject, stored.keyId);
      const keyMaterial = openCopy(escrowKey, stored, context);
      if (keyMaterial === null) {
        left.push(stored.keyId);
        continue;
      }
      try {
        const wrapped = await this.keyPort.wrapDataKey(keyMaterial, context);
        recovered += (await this.store.updateWrapped(tx, stored.keyId, wrapped)) ? 1 : 0;
      } finally {
        keyMaterial.fill(0);
      }
    }
    return { recovered, left };
  }

  /**
   * Opens one live key under each wrapping key the holder's keys use, skipping those already in
   * `proven` and adding the rest. Throws at the first that does not open, naming it.
   */
  async proveWrappingKeys(tx: TenantTransaction, proven: Set<string>): Promise<void> {
    const tenantId = await boundScope(tx);
    for (const stored of await this.store.sampleByWrappingKey(tx)) {
      const id = stored.wrapped?.wrappingKeyId;
      if (id === undefined || proven.has(id)) continue;
      try {
        wipe(await this.unwrap(stored, tenantId));
      } catch (error) {
        const reason =
          error instanceof CryptoError ? error.reason : CRYPTO_ERROR_REASONS.unwrapFailed;
        throw new CryptoError(reason, `The keys under ${id} do not open (${reason}).`, {
          cause: error,
        });
      }
      proven.add(id);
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

  private async unwrap(stored: StoredDataKey, tenantId: string): Promise<DataKey> {
    if (stored.wrapped === null) {
      throw destroyed(stored.keyId);
    }
    const keyMaterial = await this.keyPort.unwrapDataKey(
      stored.wrapped,
      wrapContext(tenantId, stored.subjectId, stored.keyId),
    );
    return { keyId: stored.keyId, tenantId, subjectId: stored.subjectId, keyMaterial };
  }
}

/** Zeroes a data key's memory. Call it in a `finally` once the operation that needed it is done. */
export function wipe(key: DataKey): void {
  key.keyMaterial.fill(0);
}

function destroyed(keyId: string): CryptoError {
  return new CryptoError(
    CRYPTO_ERROR_REASONS.dataKeyDestroyed,
    `Data key ${keyId} was destroyed; what it protected cannot be read.`,
  );
}

function parseSubjectId(subjectId: string): string {
  const parsed = subjectIdSchema.safeParse(subjectId);
  if (!parsed.success) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.invalidSubject,
      'A person key subject must be a UUID.',
    );
  }
  return parsed.data.toLowerCase();
}

function wrapContext(tenantId: string, subjectId: string, keyId: string): string {
  return `pm.person-data-key.v2:tenant:${tenantId.toLowerCase()}:subject:${subjectId.toLowerCase()}:key:${keyId.toLowerCase()}`;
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

/** The tenant bound to the transaction. Refuses one without a tenant or a holding organisation. */
async function boundScope(tx: TenantTransaction): Promise<string> {
  const result = await tx.execute<{ tenant_id: string | null; holder_id: string | null }>(
    sql`select nullif(current_setting('app.tenant_id', true), '') as tenant_id,
               nullif(current_setting('app.party_org_id', true), '') as holder_id`,
  );
  const { tenant_id: tenantId = null, holder_id: holderId = null } = result.rows[0] ?? {};
  if (tenantId === null) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.tenantNotBound,
      'The transaction is not bound to a tenant. Open it with withScope.',
    );
  }
  if (holderId === null) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.holderNotBound,
      'The transaction names no holding organisation. Open it with withScope and partyOrgId.',
    );
  }
  return tenantId;
}
