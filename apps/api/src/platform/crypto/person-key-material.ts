/**
 * What the two person key services share: the wrap context, the bound scope, the errors and the one
 * way a stored key is opened.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import type { KeyPort } from './key-port.js';
import type { StoredDataKey } from './person-data-key-store.js';

/** A plain data key in memory. Hold it only as long as one operation needs it, then call `wipe()`. */
export interface DataKey {
  readonly keyId: string;
  /** Whose key it is. Sealing binds both into the field's authenticated data. */
  readonly tenantId: string;
  readonly subjectId: string;
  readonly keyMaterial: Uint8Array;
}

/** Zeroes a data key's memory. Call it in a `finally` once the operation that needed it is done. */
export function wipe(key: DataKey): void {
  key.keyMaterial.fill(0);
}

export async function unwrapStored(
  keyPort: KeyPort,
  stored: StoredDataKey,
  tenantId: string,
): Promise<DataKey> {
  if (stored.wrapped === null) {
    throw destroyed(stored.keyId);
  }
  if (stored.lostAt !== null) {
    throw lost(stored.keyId);
  }
  const keyMaterial = await keyPort.unwrapDataKey(
    stored.wrapped,
    wrapContext(tenantId, stored.subjectId, stored.keyId),
  );
  return { keyId: stored.keyId, tenantId, subjectId: stored.subjectId, keyMaterial };
}

export function destroyed(keyId: string): CryptoError {
  return new CryptoError(
    CRYPTO_ERROR_REASONS.dataKeyDestroyed,
    `Data key ${keyId} was destroyed; what it protected cannot be read.`,
  );
}

export function lost(keyId: string): CryptoError {
  return new CryptoError(
    CRYPTO_ERROR_REASONS.dataKeyLost,
    `Data key ${keyId} is marked lost; what it protects cannot be read until it is recovered.`,
  );
}

const subjectIdSchema = z.uuid();

export function parseSubjectId(subjectId: string): string {
  const parsed = subjectIdSchema.safeParse(subjectId);
  if (!parsed.success) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.invalidSubject,
      'A person key subject must be a UUID.',
    );
  }
  return parsed.data.toLowerCase();
}

export function wrapContext(tenantId: string, subjectId: string, keyId: string): string {
  return `pm.person-data-key.v2:tenant:${tenantId.toLowerCase()}:subject:${subjectId.toLowerCase()}:key:${keyId.toLowerCase()}`;
}

/** The tenant bound to the transaction. Refuses one without a tenant or a holding organisation. */
export async function boundScope(tx: TenantTransaction): Promise<string> {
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
