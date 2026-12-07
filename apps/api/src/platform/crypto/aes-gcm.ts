import { createCipheriv, createDecipheriv } from 'node:crypto';

/**
 * AES-256-GCM over `node:crypto`: 32-byte key, 96-bit (12-byte) nonce, 128-bit (16-byte) tag.
 * The nonce is a parameter so the NIST/McGrew-Viega test vectors can run; production callers
 * (the field envelope and the development key adapter) always pass a fresh random nonce.
 */

export const AES_KEY_BYTES = 32;
export const GCM_NONCE_BYTES = 12;
export const GCM_TAG_BYTES = 16;

export interface GcmSealed {
  readonly ciphertext: Uint8Array;
  readonly tag: Uint8Array;
}

function assertKeyAndNonce(key: Uint8Array, nonce: Uint8Array): void {
  if (key.length !== AES_KEY_BYTES) {
    throw new RangeError(`An AES-256 key is ${String(AES_KEY_BYTES)} bytes.`);
  }
  if (nonce.length !== GCM_NONCE_BYTES) {
    throw new RangeError(`A GCM nonce is ${String(GCM_NONCE_BYTES)} bytes.`);
  }
}

export function aesGcmSeal(
  key: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  associatedData: Uint8Array,
): GcmSealed {
  assertKeyAndNonce(key, nonce);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: GCM_TAG_BYTES });
  cipher.setAAD(associatedData);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { ciphertext: new Uint8Array(ciphertext), tag: new Uint8Array(cipher.getAuthTag()) };
}

/**
 * Returns the plaintext, or throws when the tag does not verify (wrong key, nonce, associated
 * data, ciphertext or tag). Node's own message is generic on purpose; callers add context.
 */
export function aesGcmOpen(
  key: Uint8Array,
  nonce: Uint8Array,
  sealed: GcmSealed,
  associatedData: Uint8Array,
): Uint8Array {
  assertKeyAndNonce(key, nonce);
  if (sealed.tag.length !== GCM_TAG_BYTES) {
    throw new RangeError(`A GCM tag is ${String(GCM_TAG_BYTES)} bytes.`);
  }
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: GCM_TAG_BYTES });
  decipher.setAAD(associatedData);
  decipher.setAuthTag(sealed.tag);
  return new Uint8Array(Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]));
}
