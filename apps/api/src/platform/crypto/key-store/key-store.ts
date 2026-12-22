import { readFileSync } from 'node:fs';
import type { KeyStoreConfig } from '../../../config/key-store-config.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../crypto.errors.js';
import { TransitClient } from './transit-client.js';

/** Injection token. */
export const KEY_STORE = 'PLATFORM_KEY_STORE';

/** The sessions' own key-encryption key (ADR-0011), never the person data one. */
export const SESSION_KEY_NAME = 'pm-session-kek';
/** The master key that wraps person data keys (D-07). */
export const PERSON_DATA_KEY_NAME = 'pm-person-data-kek';

/** The process's clients of the key store, one per token. Null where nothing uses the store. */
export interface KeyStore {
  readonly sessions: TransitClient | null;
  readonly personData: TransitClient | null;
}

/** The clients that exist, each with its use, for start-up, renewal and readiness. */
export function keyStoreClients(
  keyStore: KeyStore,
): { readonly use: keyof KeyStore; readonly client: TransitClient }[] {
  return (['sessions', 'personData'] as const).flatMap((use) => {
    const client = keyStore[use];
    return client === null ? [] : [{ use, client }];
  });
}

export function createKeyStore(config: KeyStoreConfig | null): KeyStore {
  if (config === null) {
    return { sessions: null, personData: null };
  }
  const ca = config.caFile === null ? null : readCa(config.caFile);
  const client = (tokenFile: string | null, keyName: string): TransitClient | null =>
    tokenFile === null
      ? null
      : new TransitClient({
          url: config.url,
          mount: config.mount,
          timeoutMs: config.timeoutMs,
          keyName,
          tokenFile,
          ca,
        });
  return {
    sessions: client(config.sessionTokenFile, SESSION_KEY_NAME),
    personData: client(config.dataTokenFile, PERSON_DATA_KEY_NAME),
  };
}

function readCa(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.providerNotConfigured,
      `The key store certificate authority file (KEY_STORE_CA_FILE) cannot be read: ${file}`,
      { cause: error },
    );
  }
}
