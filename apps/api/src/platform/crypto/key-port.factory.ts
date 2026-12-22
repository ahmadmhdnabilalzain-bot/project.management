import type { CryptoConfig } from '../../config/crypto-config.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { DevelopmentKeyPort } from './development-key-port.js';
import type { KeyPort, KeyRef, WrappedDataKey } from './key-port.js';
import type { KeyStore } from './key-store/key-store.js';
import { TransitKeyPort } from './transit-key-port.js';

/** What `createKeyPort` needs to know about the process. A narrow slice of `AppConfig`. */
export interface KeyPortSettings {
  readonly deploymentProfile: 'local' | 'demo' | 'production';
  readonly crypto: CryptoConfig;
}

/**
 * Stands in when no provider is configured. Every call fails loudly with `PROVIDER_NOT_CONFIGURED`
 * (503), so a deployment that forgot the setting fails on first use with a clear reason. There is
 * no fallback to a default key, ever.
 */
export class UnconfiguredKeyPort implements KeyPort {
  readonly providerId = 'unconfigured';

  rewrapDataKey(_wrapped: WrappedDataKey, _context: string): Promise<WrappedDataKey> {
    return Promise.reject(notConfigured());
  }
  holdsWrappingKey(_wrappingKeyId: string): Promise<boolean> {
    return Promise.reject(notConfigured());
  }
  sign(_keyRef: KeyRef, _message: Uint8Array): Promise<Uint8Array> {
    return Promise.reject(notConfigured());
  }
  publicKey(_keyRef: KeyRef): Promise<Uint8Array> {
    return Promise.reject(notConfigured());
  }
  wrapDataKey(_dataKey: Uint8Array, _context: string): Promise<WrappedDataKey> {
    return Promise.reject(notConfigured());
  }
  unwrapDataKey(_wrapped: WrappedDataKey, _context: string): Promise<Uint8Array> {
    return Promise.reject(notConfigured());
  }
}

function notConfigured(): CryptoError {
  return new CryptoError(
    CRYPTO_ERROR_REASONS.providerNotConfigured,
    'No key provider is configured (CRYPTO_KEY_PROVIDER).',
  );
}

/**
 * Builds the key port for this process. **Production refuses the development adapter**, here as
 * well as in the environment schema (`checkCryptoEnv`): the schema catches it at start-up with a
 * variable name, and this is the second lock for a caller that builds settings by hand. This is the
 * same fail-closed pattern as the `DEPLOYMENT_PROFILE` check in `app-config.ts`.
 */
export function createKeyPort(settings: KeyPortSettings, keyStore?: KeyStore): KeyPort {
  const {
    provider,
    developmentRootKey,
    developmentRetiredRootKeys: retiredRootKeys,
  } = settings.crypto;
  if (provider === null) {
    return new UnconfiguredKeyPort();
  }
  if (provider === 'transit') {
    const client = keyStore?.personData ?? null;
    if (client === null) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.providerNotConfigured,
        'The transit key provider needs KEY_STORE_URL and DATA_KEY_STORE_TOKEN_FILE.',
      );
    }
    return new TransitKeyPort(client);
  }
  if (settings.deploymentProfile === 'production') {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.providerRefusedInProduction,
      `The ${provider} key provider must not run in the production profile. Use a managed key adapter (ADR-0012).`,
    );
  }
  if (developmentRootKey === null) {
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.providerNotConfigured,
      'The development key provider needs CRYPTO_DEV_ROOT_KEY.',
    );
  }
  return new DevelopmentKeyPort(developmentRootKey, retiredRootKeys);
}
