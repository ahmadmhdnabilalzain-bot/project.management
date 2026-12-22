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
 *
 * **Key ring (master-key rotation).** The adapter holds the current root and any number of
 * retired roots. Each root has its own wrapping key and fingerprint (`wrappingKeyId`). Wrapping
 * always uses the current root. Unwrapping accepts any root in the ring, found by the id stored
 * with the wrapped key, and `rewrapDataKey` moves a key to the current root. Signing keys derive
 * from the current root, so rotating the root changes what `publicKey(keyRef)` returns for a
 * name: that is acceptable for this development adapter only, because signature verification
 * reads the public keys stored when each key was created, never this adapter.
 */
export class DevelopmentKeyPort implements KeyPort {
  readonly providerId = 'development';

  /** A fingerprint of the current root key: loggable, and stored with each wrapped key to find its root again. */
  readonly wrappingKeyId: string;

  private readonly wrappingKeys = new Map<string, Uint8Array>();

  /**
   * @param rootKey the current root, used to wrap and to sign
   * @param retiredRootKeys earlier roots, kept only so data keys wrapped under them still unwrap
   */
  constructor(
    private readonly rootKey: Uint8Array,
    retiredRootKeys: readonly Uint8Array[] = [],
    private readonly randomBytes: (size: number) => Uint8Array = nodeRandomBytes,
  ) {
    for (const root of [rootKey, ...retiredRootKeys]) {
      if (root.length !== DEVELOPMENT_ROOT_KEY_BYTES) {
        throw new CryptoError(
          CRYPTO_ERROR_REASONS.invalidDataKey,
          `A development root key must be ${String(DEVELOPMENT_ROOT_KEY_BYTES)} bytes.`,
        );
      }
      this.wrappingKeys.set(rootFingerprint(root), deriveKey(root, WRAP_DOMAIN, AES_KEY_BYTES));
    }
    this.wrappingKeyId = rootFingerprint(rootKey);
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
      this.currentWrappingKey(),
      nonce,
      dataKey,
      this.wrapAssociatedData(this.wrappingKeyId, context),
    );
    const bytes = new Uint8Array(nonce.length + ciphertext.length + tag.length);
    bytes.set(nonce, 0);
    bytes.set(ciphertext, nonce.length);
    bytes.set(tag, nonce.length + ciphertext.length);
    return Promise.resolve({ wrappingKeyId: this.wrappingKeyId, bytes });
  }

  unwrapDataKey(wrapped: WrappedDataKey, context: string): Promise<Uint8Array> {
    const wrappingKey = this.wrappingKeys.get(wrapped.wrappingKeyId);
    if (wrappingKey === undefined) {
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
        aesGcmOpen(
          wrappingKey,
          nonce,
          { ciphertext, tag },
          this.wrapAssociatedData(wrapped.wrappingKeyId, context),
        ),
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

  holdsWrappingKey(wrappingKeyId: string): Promise<boolean> {
    return Promise.resolve(this.wrappingKeys.has(wrappingKeyId));
  }

  async rewrapDataKey(wrapped: WrappedDataKey, context: string): Promise<WrappedDataKey> {
    if (wrapped.wrappingKeyId === this.wrappingKeyId) {
      // Still authenticate it, so a tampered key is never reported as "already current".
      const plain = await this.unwrapDataKey(wrapped, context);
      plain.fill(0);
      return wrapped;
    }
    const plain = await this.unwrapDataKey(wrapped, context);
    try {
      return await this.wrapDataKey(plain, context);
    } finally {
      plain.fill(0);
    }
  }

  private currentWrappingKey(): Uint8Array {
    const key = this.wrappingKeys.get(this.wrappingKeyId);
    if (key === undefined) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.storageInvariant,
        'The current wrapping key is missing.',
      );
    }
    return key;
  }

  private wrapAssociatedData(wrappingKeyId: string, context: string): Uint8Array {
    return encodeLengthPrefixed([WRAP_DOMAIN, wrappingKeyId, context]);
  }

  private signingSeed(keyRef: KeyRef): Uint8Array {
    if (!isKeyRef(keyRef)) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.invalidKeyRef,
        'A key reference is 1 to 128 lower-case letters, digits, dots, colons, underscores or hyphens.',
      );
    }
    return deriveKey(this.rootKey, `${SIGN_DOMAIN}:${keyRef}`, ED25519_SEED_BYTES);
  }
}

function rootFingerprint(root: Uint8Array): string {
  return `dev:${createHash('sha256').update(root).digest('hex').slice(0, 16)}`;
}

function deriveKey(root: Uint8Array, info: string, length: number): Uint8Array {
  return new Uint8Array(hkdfSync('sha256', root, new Uint8Array(0), info, length));
}
