import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Seals a small secret for storage at rest (an HMAC device secret, ADR-0010 D1). Provider-neutral:
 * the production adapter wraps the secret under a KMS key and arrives with ADR-0012. The adapter
 * here is AES-256-GCM under a key supplied by configuration, for the local and demo profiles and
 * for any deployment whose key comes from a secret manager.
 *
 * Shaped to become an adapter over the provider-neutral key port that the BFF work (ADR-0011,
 * wrapped data keys, one per key id) brings: `keyId` names the key, `seal` and `open` take the row
 * binding as `aad`. Whichever change lands second converges the two.
 *
 * `aad` (additional authenticated data) binds a sealed value to its row: moving the ciphertext to
 * another device or tenant makes `open` fail.
 */
export interface SealedSecret {
  readonly keyId: string;
  /** `iv (12) || tag (16) || ciphertext`. */
  readonly bytes: Buffer;
}

export interface SecretSealer {
  seal(plaintext: Uint8Array, aad: string): SealedSecret;
  /** Throws `SecretSealingError` for an unknown key id, a modified value or a different `aad`. */
  open(sealed: SealedSecret, aad: string): Buffer;
}

export class SecretSealingError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'SecretSealingError';
  }
}

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ALGORITHM = 'aes-256-gcm';

export class AesGcmSecretSealer implements SecretSealer {
  constructor(
    private readonly keys: ReadonlyMap<string, Buffer>,
    private readonly activeKeyId: string,
  ) {
    for (const [id, key] of keys) {
      if (key.length !== KEY_BYTES) {
        throw new SecretSealingError(`Sealing key "${id}" must be ${String(KEY_BYTES)} bytes.`);
      }
    }
    if (!keys.has(activeKeyId)) {
      throw new SecretSealingError(
        `The active sealing key "${activeKeyId}" is not in the key set.`,
      );
    }
  }

  seal(plaintext: Uint8Array, aad: string): SealedSecret {
    const key = this.keys.get(this.activeKeyId);
    if (key === undefined) {
      throw new SecretSealingError('The active sealing key is missing.');
    }
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { keyId: this.activeKeyId, bytes: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]) };
  }

  open(sealed: SealedSecret, aad: string): Buffer {
    const key = this.keys.get(sealed.keyId);
    if (key === undefined) {
      throw new SecretSealingError('The sealing key of this value is not available.');
    }
    if (sealed.bytes.length <= IV_BYTES + TAG_BYTES) {
      throw new SecretSealingError('The sealed value is malformed.');
    }
    const iv = sealed.bytes.subarray(0, IV_BYTES);
    const tag = sealed.bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = sealed.bytes.subarray(IV_BYTES + TAG_BYTES);
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv);
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (error) {
      // The message is generic on purpose: it never says whether the tag, the key or the aad was wrong.
      throw new SecretSealingError('The sealed value could not be opened.', { cause: error });
    }
  }
}

/** Used when no key is configured: sealing fails loudly instead of storing a secret in the clear. */
export class UnconfiguredSecretSealer implements SecretSealer {
  seal(): never {
    throw new SecretSealingError('No sealing key is configured.');
  }

  open(): never {
    throw new SecretSealingError('No sealing key is configured.');
  }
}

export const SECRET_SEALER = Symbol('SECRET_SEALER');
