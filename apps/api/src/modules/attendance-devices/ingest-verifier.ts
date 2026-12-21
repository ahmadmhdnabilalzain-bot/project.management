import {
  type SignatureHeaders,
  computeSignature,
  rawBodyDigest,
  signaturesMatch,
  signingString,
  signingStringForDigest,
} from './ingest-signature.js';
import type { FixedWindowRateLimiter } from './replay-guards.js';
import { StrictJsonError, parseStrictJson } from './strict-json.js';

/** A fixed stand-in secret: lets an unknown device cost the same MAC work as a known one. */
const UNKNOWN_DEVICE_SECRET = Buffer.alloc(32, 0x5a);

export type Verification =
  /** `parsed` is set only when verifying needed the parse: the body is never parsed twice. */
  | { readonly ok: true; readonly parsed?: { readonly body: unknown } }
  | { readonly ok: false; readonly failure: 'bad_signature' | 'body' };

/** One strict parse; null when the bytes are not one clean JSON value. */
export function tryParse(rawBody: Uint8Array): { readonly body: unknown } | null {
  try {
    return { body: parseStrictJson(rawBody) };
  } catch (error) {
    if (error instanceof StrictJsonError) {
      return null;
    }
    throw error;
  }
}

/** The MAC work done for a device that cannot authenticate. Nothing is parsed. */
export function verifyNothing(headers: SignatureHeaders, rawBody: Uint8Array): void {
  const signing = signingStringForDigest(headers, rawBodyDigest(rawBody));
  signaturesMatch(computeSignature(UNKNOWN_DEVICE_SECRET, signing), headers.signature);
}

/**
 * Verifies a request against a registered device's secret.
 *
 * The signature covers the digest of the RFC 8785 form of the body (ADR-0010). A device that sends
 * that form is verified over the raw bytes, so nothing is parsed before the MAC has passed. A body
 * in another formatting can only be canonicalised by parsing it, so that is done for a registered
 * device alone, and no longer once this (address, device) has failed `failures`' limit of times.
 */
export function verifyRequest(
  headers: SignatureHeaders,
  rawBody: Uint8Array,
  secret: Uint8Array,
  failures: { readonly limiter: FixedWindowRateLimiter; readonly key: string },
): Verification {
  const matches = (signing: string): boolean =>
    signaturesMatch(computeSignature(secret, signing), headers.signature);
  if (matches(signingStringForDigest(headers, rawBodyDigest(rawBody)))) {
    return { ok: true };
  }
  if (failures.limiter.exhausted(failures.key)) {
    return { ok: false, failure: 'bad_signature' };
  }
  const parsed = tryParse(rawBody);
  if (parsed !== null && matches(signingString({ ...headers, body: parsed.body }))) {
    return { ok: true, parsed };
  }
  failures.limiter.hit(failures.key);
  return { ok: false, failure: parsed === null ? 'body' : 'bad_signature' };
}
