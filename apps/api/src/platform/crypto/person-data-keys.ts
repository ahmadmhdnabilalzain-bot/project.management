import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { AES_KEY_BYTES } from './aes-gcm.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import type { KeyPort } from './key-port.js';
import type { DestroyOutcome, PersonDataKeyStore, StoredDataKey } from './person-data-key-store.js';

/** A plain data key in memory. Hold it only as long as one operation needs it, then call `wipe()`. */
export interface DataKey {
  readonly keyId: string;
  readonly material: Uint8Array;
}

export type { DestroyOutcome };

const subjectIdSchema = z.uuid();

/**
 * Per-person data keys: one 32-byte key per person record, created lazily on first use, stored
 * wrapped by the {@link KeyPort} and never logged (D-07 envelope encryption, signatures design
 * section 5, staff documents design section 3).
 *
 * - **Tenant from the transaction.** There is no tenant argument. The transaction must be opened
 *   with `withTenant` or `withScope`; RLS then confines every statement to that tenant.
 * - **Bound to its owner.** The wrap context is `tenant + subject`, so a wrapped key copied to
 *   another person's row fails to unwrap.
 * - **Never in the clear at rest.** The plain key exists in memory for one call.
 * - **Crypto-shredding.** {@link destroy} tombstones the row. Everything sealed under the key is
 *   unreadable afterwards, in the database and in every backup that holds only the wrapped key
 *   (the root key outlives the backups, so a backup's copy of the wrapped key is the one residual
 *   path: it ends when that backup expires, ADR-0019 D10.4). An erased person is never handed a
 *   new key ({@link CRYPTO_ERROR_REASONS.dataKeyDestroyed}).
 *
 * No caching in this slice: each `forSubject` or `byKeyId` is one select and one `unwrapDataKey`.
 * A cache needs an invalidation rule on destroy, so it is a separate, measured change (Standards §11).
 */
export class PersonDataKeys {
  constructor(
    private readonly keyPort: KeyPort,
    private readonly store: PersonDataKeyStore,
    private readonly logger: Pick<PinoLogger, 'info' | 'debug'>,
    private readonly randomBytes: (size: number) => Uint8Array = nodeRandomBytes,
  ) {}

  /** The person's key, creating and wrapping a new one on first use. Refuses an erased person. */
  async forSubject(tx: TenantTransaction, subjectId: string): Promise<DataKey> {
    const subject = parseSubjectId(subjectId);
    const tenantId = await boundTenant(tx);
    const existing = await this.store.findBySubject(tx, subject);
    return this.unwrap(existing ?? (await this.create(tx, tenantId, subject)), tenantId);
  }

  /** The key an envelope names. `dataKeyNotFound` for an unknown or other-tenant id, `dataKeyDestroyed` after shredding. */
  async byKeyId(tx: TenantTransaction, keyId: string): Promise<DataKey> {
    const tenantId = await boundTenant(tx);
    const stored = z.uuid().safeParse(keyId).success
      ? await this.store.findByKeyId(tx, keyId)
      : null;
    if (stored === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.dataKeyNotFound,
        `No data key ${keyId} exists in this tenant.`,
      );
    }
    return this.unwrap(stored, tenantId);
  }

  /**
   * Crypto-shredding for PDPL erasure: destroys the person's wrapped key. Idempotent, and
   * fail-closed: a person who has no key yet gets a tombstone, so a later or concurrent first use
   * cannot give an erased person a fresh key. The caller writes the erasure-ledger record and the
   * audit event in the same transaction (ADR-0019 D10).
   */
  async destroy(tx: TenantTransaction, subjectId: string): Promise<DestroyOutcome> {
    const subject = parseSubjectId(subjectId);
    await boundTenant(tx);
    const { outcome, keyId } = await this.store.destroy(tx, subject);
    if (outcome !== 'already_destroyed') {
      this.logger.info({ keyId, subjectId: subject, outcome }, 'Person data key destroyed');
    }
    return outcome;
  }

  private async create(
    tx: TenantTransaction,
    tenantId: string,
    subjectId: string,
  ): Promise<StoredDataKey> {
    const material = new Uint8Array(this.randomBytes(AES_KEY_BYTES));
    try {
      const wrapped = await this.keyPort.wrapDataKey(material, wrapContext(tenantId, subjectId));
      const inserted = await this.store.insertIfAbsent(tx, {
        subjectId,
        wrappingKeyId: wrapped.wrappingKeyId,
        wrappedBytes: wrapped.bytes,
      });
      // A concurrent first use may have won the insert: use its row and drop ours.
      const stored = await this.store.findBySubject(tx, subjectId);
      if (stored === null) {
        throw new CryptoError(
          CRYPTO_ERROR_REASONS.storageInvariant,
          'A data key was inserted but cannot be read back.',
        );
      }
      if (inserted) {
        this.logger.info(
          { keyId: stored.keyId, subjectId, wrappingKeyId: wrapped.wrappingKeyId },
          'Person data key created',
        );
      }
      return stored;
    } finally {
      material.fill(0);
    }
  }

  private async unwrap(stored: StoredDataKey, tenantId: string): Promise<DataKey> {
    if (stored.wrapped === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
        `Data key ${stored.keyId} was destroyed; what it protected cannot be read.`,
      );
    }
    const material = await this.keyPort.unwrapDataKey(
      stored.wrapped,
      wrapContext(tenantId, stored.subjectId),
    );
    return { keyId: stored.keyId, material };
  }
}

/** Zeroes a data key's memory. Call it in a `finally` once the operation that needed it is done. */
export function wipe(key: DataKey): void {
  key.material.fill(0);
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

function wrapContext(tenantId: string, subjectId: string): string {
  return `pm.person-data-key.v1:tenant:${tenantId.toLowerCase()}:subject:${subjectId.toLowerCase()}`;
}

/** The tenant bound to the transaction, or a `TENANT_NOT_BOUND` caller-bug error. */
async function boundTenant(tx: TenantTransaction): Promise<string> {
  const result = await tx.execute<{ tenant_id: string | null }>(
    sql`select nullif(current_setting('app.tenant_id', true), '') as tenant_id`,
  );
  const tenantId = result.rows[0]?.tenant_id ?? null;
  if (tenantId === null) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.tenantNotBound,
      'The transaction is not bound to a tenant. Open it with withTenant or withScope.',
    );
  }
  return tenantId;
}
