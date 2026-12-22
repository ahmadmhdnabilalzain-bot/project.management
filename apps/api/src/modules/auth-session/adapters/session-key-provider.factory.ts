import type { KeyStore } from '../../../platform/crypto/key-store/key-store.js';
import type { SessionKeyProvider } from '../ports/session-key-provider.port.js';
import { LocalKeyProvider } from './local-key-provider.js';
import { TransitSessionKeyProvider } from './transit-session-key-provider.js';

/** The configured provider, or a stop: there is no fallback from `managed` to a local key. */
export function createSessionKeyProvider(
  auth: {
    readonly keyProvider: 'local' | 'managed';
    readonly localKeyEncryptionKey: Buffer | null;
  },
  keyStore: KeyStore,
): SessionKeyProvider {
  if (auth.keyProvider === 'managed') {
    if (keyStore.sessions === null) {
      throw new Error(
        'SESSION_KEY_PROVIDER=managed needs KEY_STORE_URL and SESSION_KEY_STORE_TOKEN_FILE.',
      );
    }
    return new TransitSessionKeyProvider(keyStore.sessions);
  }
  if (auth.localKeyEncryptionKey === null) {
    throw new Error('SESSION_KEY_PROVIDER=local needs SESSION_LOCAL_KEK.');
  }
  return new LocalKeyProvider(auth.localKeyEncryptionKey);
}
