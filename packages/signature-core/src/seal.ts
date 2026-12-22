import { createPublicKey, verify } from 'node:crypto';

import { z } from 'zod';

import { SignatureCoreError } from './errors.js';
import { evidenceDigest, hashEnvelope, type Envelope } from './envelope.js';

/**
 * The server seal (design section 5.2): Ed25519 over
 * `"pm.signature.v1" || 0x00 || evidenceSha256`, a raw 64-byte signature (RFC 8032).
 * The domain prefix stops a seal being valid in another context under the same key.
 * `evidenceSha256` enters the message as its 32 raw bytes, not as hex text.
 */

export const SEAL_DOMAIN = 'pm.signature.v1';
export const SEAL_SIGNATURE_LENGTH = 64;

/**
 * The encodings of the points of small order, without the sign bit (the list libsodium refuses).
 * As a public key such a point verifies signatures that nobody made. Some builds of the crypto
 * library accept such a key and some refuse it, which is why we refuse it ourselves.
 */
const SMALL_ORDER_POINTS: ReadonlySet<string> = new Set([
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000000',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
]);

function isSmallOrder(x: string): boolean {
  const point = Buffer.from(x, 'base64url');
  point[31] = (point[31] ?? 0) & 0x7f;
  return SMALL_ORDER_POINTS.has(point.toString('hex'));
}

/** RFC 8037: an Ed25519 public key as a JWK. `x` is the 32 raw bytes, base64url. */
export const sealPublicJwkSchema = z.strictObject({
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  x: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .refine((x) => !isSmallOrder(x), 'is a point of small order'),
});

export type SealPublicJwk = z.infer<typeof sealPublicJwkSchema>;

/**
 * The narrowed view of the ADR-0012 key port that this package needs. `sign` signs the message
 * itself (Ed25519 takes no separate digest) and returns the raw 64-byte signature.
 */
export interface SealKeyPort {
  sign(keyId: string, message: Uint8Array): Promise<Uint8Array>;
}

export function sealMessage(evidence: Uint8Array): Uint8Array {
  const prefix = new TextEncoder().encode(SEAL_DOMAIN);
  const message = new Uint8Array(prefix.length + 1 + evidence.length);
  message.set(prefix, 0);
  message.set(evidence, prefix.length + 1);
  return message;
}

export interface SealedEvidence {
  readonly evidenceSha256: string;
  readonly sealSignature: Uint8Array;
}

/** Seals an envelope through the key port. A port failure propagates with context. */
export async function sealEnvelope(port: SealKeyPort, envelope: Envelope): Promise<SealedEvidence> {
  const digest = evidenceDigest(envelope);
  const kid = envelope.seal.kid;
  let signature: Uint8Array;
  try {
    signature = await port.sign(kid, sealMessage(digest));
  } catch (error) {
    throw new SignatureCoreError(
      'SEAL_SIGNING_FAILED',
      `the key port could not sign with key ${kid}`,
      {
        cause: error,
      },
    );
  }
  if (signature.length !== SEAL_SIGNATURE_LENGTH) {
    throw new SignatureCoreError(
      'SEAL_SIGNING_FAILED',
      `key ${kid} returned ${String(signature.length)} signature bytes, expected the raw ${String(SEAL_SIGNATURE_LENGTH)}-byte form`,
    );
  }
  return { evidenceSha256: hashEnvelope(envelope), sealSignature: signature };
}

export type SealCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'KEY_MALFORMED' | 'SIGNATURE_MALFORMED' | 'SIGNATURE_MISMATCH';
    };

/** Verifies a seal. Returns a typed reason instead of throwing for any bad input. */
export function checkSeal(
  publicKey: unknown,
  evidence: Uint8Array,
  signature: Uint8Array,
): SealCheck {
  const jwk = sealPublicJwkSchema.safeParse(publicKey);
  if (!jwk.success) return { ok: false, reason: 'KEY_MALFORMED' };
  if (signature.length !== SEAL_SIGNATURE_LENGTH)
    return { ok: false, reason: 'SIGNATURE_MALFORMED' };
  let key;
  try {
    key = createPublicKey({ key: jwk.data, format: 'jwk' });
  } catch {
    // A well-formed JWK that node cannot load: the stored key is unusable.
    return { ok: false, reason: 'KEY_MALFORMED' };
  }
  const valid = verify(null, sealMessage(evidence), key, signature);
  return valid ? { ok: true } : { ok: false, reason: 'SIGNATURE_MISMATCH' };
}
