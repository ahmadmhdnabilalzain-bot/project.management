import { eq } from 'drizzle-orm';
import { currentTenantId } from '../database/schema/current-tenant.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { ColumnEncryption } from './column-encryption.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import type { FieldBinding } from './field-envelope.js';
import { keyCanary } from './person-data-key.schema.js';

/** The canary's "person": a reserved id that no record can have (a random UUID is never this). */
export const CANARY_SUBJECT = '00000000-0000-4000-8000-00000000ca17';
/** Who holds the canary's key: no organisation. The migration's holder trigger names it too. */
export const CANARY_HOLDER = CANARY_SUBJECT;
export const CANARY_TEXT = 'pm key canary v1';

export interface KeyCanaryStore {
  find(tx: TenantTransaction): Promise<{ tenantId: string; envelope: Uint8Array } | null>;
  /** Does nothing when the tenant already has one. */
  insert(tx: TenantTransaction, tenantId: string, envelope: Uint8Array): Promise<void>;
}

export class DrizzleKeyCanaryStore implements KeyCanaryStore {
  async find(tx: TenantTransaction) {
    const [row] = await tx
      .select({ tenantId: keyCanary.tenantId, envelope: keyCanary.envelope })
      .from(keyCanary)
      .where(eq(keyCanary.tenantId, currentTenantId))
      .limit(1);
    return row ?? null;
  }

  async insert(tx: TenantTransaction, tenantId: string, envelope: Uint8Array): Promise<void> {
    await tx.insert(keyCanary).values({ tenantId, envelope }).onConflictDoNothing();
  }
}

const binding = (tenantId: string): FieldBinding => ({
  table: 'key_canary',
  column: 'envelope',
  rowId: tenantId.toLowerCase(),
});

/**
 * The canary is used in a transaction scoped to {@link CANARY_HOLDER}.
 *
 * Planting and checking are separate on purpose: a check that planted a missing canary would pass
 * on any keys, which is the one thing it must never do.
 */
export class KeyCanary {
  constructor(
    private readonly encryption: Pick<ColumnEncryption, 'encryptText' | 'decryptText'>,
    private readonly store: KeyCanaryStore,
  ) {}

  /** Returns whether a canary was planted now; an existing one is left alone and checked. */
  async plant(tx: TenantTransaction, tenantId: string): Promise<boolean> {
    if ((await this.store.find(tx)) !== null) {
      await this.check(tx);
      return false;
    }
    const envelope = await this.encryption.encryptText(tx, {
      subjectId: CANARY_SUBJECT,
      binding: binding(tenantId),
      text: CANARY_TEXT,
    });
    await this.store.insert(tx, tenantId, envelope);
    return true;
  }

  /** Throws unless the tenant has a canary and the keys in front of the database open it. */
  async check(tx: TenantTransaction): Promise<void> {
    const row = await this.store.find(tx);
    if (row === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.canaryMissing,
        'The tenant has no key canary. Run `keys:canary plant <tenant>` on the key store in use.',
      );
    }
    const text = await this.encryption.decryptText(tx, {
      subjectId: CANARY_SUBJECT,
      binding: binding(row.tenantId),
      envelope: row.envelope,
    });
    if (text !== CANARY_TEXT) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.storageInvariant,
        'The key canary opened to another value.',
      );
    }
  }
}
