/**
 * The API's proof that its key store can open the installation's data. It runs at start-up, where a
 * restored or replaced store that cannot is refused before the first request. A store that could not
 * be asked (sealed after a reboot, a token it refuses) proves nothing either way: the process starts,
 * reports not ready, and proves again on the next readiness check until it has succeeded once.
 */
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { CRYPTO_ERROR_REASONS, CryptoError, type CryptoErrorReason } from './crypto.errors.js';
import type { ColumnEncryption } from './column-encryption.js';
import { DrizzleKeyCanaryStore, KeyCanary } from './key-canary.js';
import { type KeyHolders, keyHolders } from './key-holders.js';
import type { PersonKeyUpkeep } from './person-key-upkeep.js';
import { type KeysProven, proveHeldKeys, proveKeys } from './prove-keys.js';

export type KeyProofState =
  | ({ readonly state: 'proven' } & KeysProven)
  | { readonly state: 'no-tenant' }
  | ({ readonly state: 'no-canary' } & KeysProven)
  | { readonly state: 'store-unavailable'; readonly reason: CryptoErrorReason };

/** The store could not be asked, so nothing is known about its keys. Not a wrong store. */
const NOT_ASKED: ReadonlySet<CryptoErrorReason> = new Set([
  CRYPTO_ERROR_REASONS.keyStoreSealed,
  CRYPTO_ERROR_REASONS.keyStoreUnreachable,
  CRYPTO_ERROR_REASONS.keyStoreTimeout,
  CRYPTO_ERROR_REASONS.keyStoreDenied,
  CRYPTO_ERROR_REASONS.keyStoreBadResponse,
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

export interface KeyProofLogger {
  warn(fields: object): void;
  error(fields: object): void;
}

export class KeyProof {
  private proven = false;
  private running: Promise<KeyProofState> | null = null;

  constructor(
    /** False where no installation data is at stake (local, demo, the development key). */
    private readonly required: boolean,
    private readonly run: () => Promise<KeyProofState>,
    private readonly logger: KeyProofLogger,
  ) {}

  /** Throws {@link KeyStoreCannotOpenDataError} for a store that answers and cannot open the data. */
  async check(): Promise<KeyProofState> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    const found = await this.running;
    if (found.state === 'store-unavailable') {
      this.logger.error({
        errorCode: found.reason,
        message:
          found.reason === CRYPTO_ERROR_REASONS.keyStoreDenied
            ? 'The key store refused the token, so its keys are not proven: issue new tokens (infra/key-store/README.md section 2)'
            : 'The key store did not answer, so its keys are not proven yet',
      });
      return found;
    }
    this.proven = true;
    if (found.state === 'no-canary') {
      this.logger.warn({ message: 'No key canary is planted: run keys:canary plant <tenant>' });
    }
    if (found.state !== 'no-tenant' && found.lost > 0) {
      this.logger.warn({ message: 'Keys marked lost were not proven', lost: found.lost });
    }
    return found;
  }

  /**
   * Before a new key is wrapped. Never waits for a proof, so that a request holding a database
   * connection cannot stall on one; it starts one, and the caller is told to try again.
   */
  assertProven(): void {
    if (!this.required || this.proven) return;
    this.check().catch((error: unknown) => {
      const code = error instanceof KeyStoreCannotOpenDataError ? error.code : 'UNEXPECTED';
      this.logger.error({ errorCode: code, message: 'The keys of the key store are not proven' });
    });
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.keyStoreNotProven,
      'The key store is not yet proven to open the data, so no new key is made.',
    );
  }

  /** At start-up: a store that could not be asked is not a reason to stop. */
  async ensureAtStartup(): Promise<void> {
    if (this.required) await this.check();
  }

  /** For readiness: proves once, and throws for as long as the keys are not proven. */
  async ensure(): Promise<void> {
    if (!this.required || this.proven) return;
    const found = await this.check();
    if (found.state === 'store-unavailable') {
      throw new CryptoError(found.reason, 'The keys of the key store are not proven yet.');
    }
  }
}

export async function proveInstallationKeys(
  database: Database,
  keys: PersonKeyUpkeep,
  encryption: ColumnEncryption,
): Promise<KeyProofState> {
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
    if (NOT_ASKED.has(error.reason)) return { state: 'store-unavailable', reason: error.reason };
    throw new KeyStoreCannotOpenDataError(error);
  }
}

/** A missing canary excuses only the canary: every key that exists must still open. */
async function proveOpens(
  holders: KeyHolders,
  keys: PersonKeyUpkeep,
  canary: KeyCanary,
): Promise<KeyProofState> {
  try {
    return { state: 'proven', ...(await proveKeys(holders, keys, canary)) };
  } catch (error) {
    const noCanary =
      error instanceof CryptoError && error.reason === CRYPTO_ERROR_REASONS.canaryMissing;
    if (!noCanary) throw error;
    return { state: 'no-canary', ...(await proveHeldKeys(holders, keys)) };
  }
}
