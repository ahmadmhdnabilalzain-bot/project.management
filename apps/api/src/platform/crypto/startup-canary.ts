/**
 * The API's start-up proof that its key store can open the installation's data. A restored or
 * replaced store that cannot is refused here, before the first request.
 */
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { CRYPTO_ERROR_REASONS, CryptoError, type CryptoErrorReason } from './crypto.errors.js';
import type { ColumnEncryption } from './column-encryption.js';
import { DrizzleKeyCanaryStore, KeyCanary } from './key-canary.js';
import { type KeyHolders, keyHolders } from './key-holders.js';
import type { PersonDataKeys } from './person-data-keys.js';
import { proveHeldKeys, proveKeys } from './prove-keys.js';

export type StartupKeyState =
  | { readonly state: 'proven' }
  | { readonly state: 'no-tenant' }
  | { readonly state: 'no-canary' }
  | { readonly state: 'store-unavailable'; readonly reason: CryptoErrorReason };

/** The store cannot be asked, so nothing is known about it. Not a wrong store. */
const UNAVAILABLE: ReadonlySet<CryptoErrorReason> = new Set([
  CRYPTO_ERROR_REASONS.keyStoreSealed,
  CRYPTO_ERROR_REASONS.keyStoreUnreachable,
  CRYPTO_ERROR_REASONS.keyStoreTimeout,
]);

export class KeyStoreCannotOpenDataError extends Error {
  readonly code = 'KEY_CANARY_FAILED';

  constructor(cause: CryptoError) {
    super(
      `Refusing to serve: the key store cannot open this installation's data (${cause.message}). ` +
        'Point the API at the right key store, or recover it: infra/key-store/README.md.',
      { cause },
    );
    this.name = 'KeyStoreCannotOpenDataError';
  }
}

export async function proveKeysAtStartup(
  database: Database,
  keys: PersonDataKeys,
  encryption: ColumnEncryption,
): Promise<StartupKeyState> {
  const result = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  const tenantId = result.rows[0]?.id ?? null;
  if (tenantId === null) return { state: 'no-tenant' };
  const canary = new KeyCanary(encryption, new DrizzleKeyCanaryStore());
  try {
    return await proveOpens(keyHolders(database, tenantId), keys, canary);
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    if (UNAVAILABLE.has(error.reason)) return { state: 'store-unavailable', reason: error.reason };
    throw new KeyStoreCannotOpenDataError(error);
  }
}

/** A missing canary excuses only the canary: every key that exists must still open. */
async function proveOpens(
  holders: KeyHolders,
  keys: PersonDataKeys,
  canary: KeyCanary,
): Promise<StartupKeyState> {
  try {
    await proveKeys(holders, keys, canary);
    return { state: 'proven' };
  } catch (error) {
    const noCanary =
      error instanceof CryptoError && error.reason === CRYPTO_ERROR_REASONS.canaryMissing;
    if (!noCanary) throw error;
    await proveHeldKeys(holders, keys);
    return { state: 'no-canary' };
  }
}
