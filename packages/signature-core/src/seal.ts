import { createPublicKey, verify } from 'node:crypto';

import { z } from 'zod';

import { SignatureCoreError } from './errors.js';
import { evidenceDigest, hashEnvelope, type Envelope } from './envelope.js';

/**
 * The server seal (design section 5.2): ES256 over
 * `"pm.signature.v1" || 0x00 || evidenceSha256`, raw 64-byte r||s (never DER).
 * The domain prefix stops a seal being valid in another context under the same key.
 * `evidenceSha256` enters the message as its 32 raw bytes, not as hex text.
 */

export const SEAL_DOMAIN = 'pm.signature.v1';
export const SEAL_SIGNATURE_LENGTH = 64;

export const ecPublicJwkSchema = z.strictObject({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  y: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export type EcPublicJwk = z.infer<typeof ecPublicJwkSchema>;

/**
 * The narrowed view of the ADR-0012 key port that this package needs. The API's
 * `KeyPort` (slice P-KEY) satisfies it. `sign` hashes the message with SHA-256
 * itself, as a KMS ES256 operation does, and returns the raw 64-byte signature.
 */
export interface SealKeyPort {
  sign(keyId: string, message: Uint8Array): Promise<Uint8Array>;
  publicKey(keyId: string): Promise<EcPublicJwk>;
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
  const jwk = ecPublicJwkSchema.safeParse(publicKey);
  if (!jwk.success) return { ok: false, reason: 'KEY_MALFORMED' };
  if (signature.length !== SEAL_SIGNATURE_LENGTH)
    return { ok: false, reason: 'SIGNATURE_MALFORMED' };
  let key;
  try {
    key = createPublicKey({ key: jwk.data, format: 'jwk' });
  } catch {
    // A well-formed JWK whose point is not on the curve: the stored key is unusable.
    return { ok: false, reason: 'KEY_MALFORMED' };
  }
  const valid = verify(
    'sha256',
    sealMessage(evidence),
    { key, dsaEncoding: 'ieee-p1363' },
    signature,
  );
  return valid ? { ok: true } : { ok: false, reason: 'SIGNATURE_MISMATCH' };
}
