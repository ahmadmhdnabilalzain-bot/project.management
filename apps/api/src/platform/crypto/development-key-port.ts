import { createHash, hkdfSync, randomBytes as nodeRandomBytes } from 'node:crypto';
import {
  aesGcmOpen,
  aesGcmSeal,
  AES_KEY_BYTES,
  GCM_NONCE_BYTES,
  GCM_TAG_BYTES,
} from './aes-gcm.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { ed25519PublicKeyFromSeed, ed25519Sign, ED25519_SEED_BYTES } from './ed25519.js';
import { encodeLengthPrefixed } from './length-prefixed.js';
import { isKeyRef, type KeyPort, type KeyRef, type WrappedDataKey } from './key-port.js';

/** The root key is exactly one AES-256 key's worth of entropy. */
export const DEVELOPMENT_ROOT_KEY_BYTES = 32;

const WRAP_DOMAIN = 'pm.key-port.dev.wrap.v1';
const SIGN_DOMAIN = 'pm.key-port.dev.sign.v1';

/**
 * Development adapter of the key port, `node:crypto` only. For local runs, tests and the demo.
 * **Production refuses it** (see `createKeyPort` and the configuration check).
 *
 * Its root key comes from configuration at start-up (`CRYPTO_DEV_ROOT_KEY`), never from the
 * repository. Every other key is derived from the root with HKDF-SHA-256 under a distinct
 * `info` label, so the wrapping key and each signing key are separate (threat model T-35: no key
 * reuse across purposes) and nothing but the root has to be stored.
 *
 * A data key is wrapped with AES-256-GCM under the derived wrapping key, a fresh random nonce
 * and the owner `context` as authenticated data.
 */
export class DevelopmentKeyPort implements KeyPort {
  readonly providerId = 'development';

  /** A fingerprint of the root key: loggable, and stored with each wrapped key to spot a root-key mix-up. */
  readonly wrappingKeyId: string;

  private readonly wrappingKey: Uint8Array;

  constructor(
    private readonly rootKey: Uint8Array,
    private readonly randomBytes: (size: number) => Uint8Array = nodeRandomBytes,
  ) {
    if (rootKey.length !== DEVELOPMENT_ROOT_KEY_BYTES) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.invalidDataKey,
        `The development root key must be ${String(DEVELOPMENT_ROOT_KEY_BYTES)} bytes.`,
      );
    }
    this.wrappingKeyId = `dev:${createHash('sha256').update(rootKey).digest('hex').slice(0, 16)}`;
    this.wrappingKey = this.derive(WRAP_DOMAIN, AES_KEY_BYTES);
  }

  sign(keyRef: KeyRef, message: Uint8Array): Promise<Uint8Array> {
    return Promise.resolve().then(() => ed25519Sign(this.signingSeed(keyRef), message));
  }

  publicKey(keyRef: KeyRef): Promise<Uint8Array> {
    return Promise.resolve().then(() => ed25519PublicKeyFromSeed(this.signingSeed(keyRef)));
  }

  wrapDataKey(dataKey: Uint8Array, context: string): Promise<WrappedDataKey> {
    if (dataKey.length !== AES_KEY_BYTES) {
      return Promise.reject(
        new CryptoError(CRYPTO_ERROR_REASONS.invalidDataKey, 'A data key is 32 bytes.'),
      );
    }
    const nonce = this.randomBytes(GCM_NONCE_BYTES);
    const { ciphertext, tag } = aesGcmSeal(
      this.wrappingKey,
      nonce,
      dataKey,
      this.wrapAssociatedData(context),
    );
    const bytes = new Uint8Array(nonce.length + ciphertext.length + tag.length);
    bytes.set(nonce, 0);
    bytes.set(ciphertext, nonce.length);
    bytes.set(tag, nonce.length + ciphertext.length);
    return Promise.resolve({ wrappingKeyId: this.wrappingKeyId, bytes });
  }

  unwrapDataKey(wrapped: WrappedDataKey, context: string): Promise<Uint8Array> {
    if (wrapped.wrappingKeyId !== this.wrappingKeyId) {
      return Promise.reject(
        new CryptoError(
          CRYPTO_ERROR_REASONS.unknownWrappingKey,
          `This provider does not hold wrapping key ${wrapped.wrappingKeyId}.`,
        ),
      );
    }
    const expectedLength = GCM_NONCE_BYTES + AES_KEY_BYTES + GCM_TAG_BYTES;
    if (wrapped.bytes.length !== expectedLength) {
      return Promise.reject(
        new CryptoError(CRYPTO_ERROR_REASONS.unwrapFailed, 'The wrapped data key is malformed.'),
      );
    }
    const nonce = wrapped.bytes.subarray(0, GCM_NONCE_BYTES);
    const ciphertext = wrapped.bytes.subarray(GCM_NONCE_BYTES, GCM_NONCE_BYTES + AES_KEY_BYTES);
    const tag = wrapped.bytes.subarray(GCM_NONCE_BYTES + AES_KEY_BYTES);
    try {
      return Promise.resolve(
        aesGcmOpen(this.wrappingKey, nonce, { ciphertext, tag }, this.wrapAssociatedData(context)),
      );
    } catch (error) {
      return Promise.reject(
        new CryptoError(
          CRYPTO_ERROR_REASONS.unwrapFailed,
          'The wrapped data key failed authentication.',
          { cause: error },
        ),
      );
    }
  }

  private wrapAssociatedData(context: string): Uint8Array {
    return encodeLengthPrefixed([WRAP_DOMAIN, this.wrappingKeyId, context]);
  }

  private signingSeed(keyRef: KeyRef): Uint8Array {
    if (!isKeyRef(keyRef)) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.invalidKeyRef,
        'A key reference is 1 to 128 lower-case letters, digits, dots, colons, underscores or hyphens.',
      );
    }
    return this.derive(`${SIGN_DOMAIN}:${keyRef}`, ED25519_SEED_BYTES);
  }

  private derive(info: string, length: number): Uint8Array {
    return new Uint8Array(hkdfSync('sha256', this.rootKey, new Uint8Array(0), info, length));
  }
}
