import {
  createPrivateKey,
  createPublicKey,
  sign as nodeSign,
  verify as nodeVerify,
} from 'node:crypto';

/**
 * Ed25519 (RFC 8032) over `node:crypto`. Pure functions on raw bytes: a 32-byte seed (the RFC's
 * "secret key"), a 32-byte public key and a 64-byte signature in the raw R-then-S form. No state,
 * no I/O. The development key adapter derives its seeds and calls these; the RFC 8032 section 7.1
 * test vectors run against them directly.
 */

export const ED25519_SEED_BYTES = 32;
export const ED25519_PUBLIC_KEY_BYTES = 32;
export const ED25519_SIGNATURE_BYTES = 64;

/** PKCS#8 header of an Ed25519 private key; the 32-byte seed follows it (RFC 8410 section 7). */
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function privateKeyFromSeed(seed: Uint8Array) {
  if (seed.length !== ED25519_SEED_BYTES) {
    throw new RangeError(`An Ed25519 seed is ${String(ED25519_SEED_BYTES)} bytes.`);
  }
  return createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
}

/** The raw 32-byte public key for a seed. */
export function ed25519PublicKeyFromSeed(seed: Uint8Array): Uint8Array {
  const jwk = createPublicKey(privateKeyFromSeed(seed)).export({ format: 'jwk' });
  if (jwk.x === undefined) {
    throw new Error('Ed25519 public key export returned no x coordinate.');
  }
  return new Uint8Array(Buffer.from(jwk.x, 'base64url'));
}

/** The raw 64-byte signature of `message`. Ed25519 is deterministic: one input, one output. */
export function ed25519Sign(seed: Uint8Array, message: Uint8Array): Uint8Array {
  return new Uint8Array(nodeSign(null, message, privateKeyFromSeed(seed)));
}

/** True only for a valid signature. Wrong lengths are false, not exceptions. */
export function ed25519Verify(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (
    publicKey.length !== ED25519_PUBLIC_KEY_BYTES ||
    signature.length !== ED25519_SIGNATURE_BYTES
  ) {
    return false;
  }
  const key = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey).toString('base64url') },
    format: 'jwk',
  });
  return nodeVerify(null, message, key, signature);
}
