import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';

/**
 * Request signing for the HMAC tier (ADR-0010 D1, "HMAC tier"). The device sends:
 *
 *   X-Device-Key-Id    pmd1.<tenantId>.<projectId>.<deviceId>
 *   X-Device-Timestamp Unix seconds
 *   X-Device-Nonce     16 to 64 characters of [A-Za-z0-9_-], unique per request
 *   X-Device-Signature base64url(HMAC-SHA256(secret, signingString))
 *
 * `signingString` is five lines joined by "\n" and covers the device id (inside the key id), the
 * timestamp, the nonce and a digest of the whole body, so every event field and its `seq` is
 * covered:
 *
 *   pm-attendance-ingest-v1
 *   <keyId>
 *   <timestamp>
 *   <nonce>
 *   <lower-case hex SHA-256 of the RFC 8785 canonical JSON of the body>
 *
 * The body is canonicalised with the shared RFC 8785 function, so the device and the server
 * hash identical bytes whatever the JSON formatting. A device should SEND the canonical bytes: the
 * server then verifies the MAC over the raw body without parsing it first (`ingest-verifier.ts`).
 *
 * There is NO time-based rejection: `X-Device-Timestamp` is covered by the MAC but never compared
 * with the server clock, because an offline device uploads old batches. A skewed event is stored
 * flagged `CLOCK_SKEW`. Replay safety is the unique inbox key (device, seq) plus a stored payload hash.
 */
export const SIGNING_PREFIX = 'pm-attendance-ingest-v1';

export const DEVICE_HEADERS = {
  keyId: 'x-device-key-id',
  timestamp: 'x-device-timestamp',
  nonce: 'x-device-nonce',
  signature: 'x-device-signature',
} as const;

const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const TIMESTAMP_PATTERN = /^[0-9]{1,12}$/;
/** HMAC-SHA256 is 32 bytes: 43 base64url characters without padding. */
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE_BYTES = 32;

export interface SignatureHeaders {
  readonly keyId: string;
  readonly timestamp: number;
  readonly nonce: string;
  readonly signature: Buffer;
}

export type HeaderValue = string | readonly string[] | undefined;

function single(value: HeaderValue): string | null {
  return typeof value === 'string' ? value : null;
}

/** Null for any missing, repeated or malformed header: the caller answers one generic 401. */
export function parseSignatureHeaders(
  headers: Readonly<Record<string, HeaderValue>>,
): SignatureHeaders | null {
  const keyId = single(headers[DEVICE_HEADERS.keyId]);
  const timestamp = single(headers[DEVICE_HEADERS.timestamp]);
  const nonce = single(headers[DEVICE_HEADERS.nonce]);
  const signature = single(headers[DEVICE_HEADERS.signature]);
  if (keyId === null || timestamp === null || nonce === null || signature === null) {
    return null;
  }
  if (
    !TIMESTAMP_PATTERN.test(timestamp) ||
    !NONCE_PATTERN.test(nonce) ||
    !SIGNATURE_PATTERN.test(signature)
  ) {
    return null;
  }
  return {
    keyId,
    timestamp: Number(timestamp),
    nonce,
    signature: Buffer.from(signature, 'base64url'),
  };
}

export function bodyDigest(body: unknown): string {
  return createHash('sha256').update(canonicalizeJson(body), 'utf8').digest('hex');
}

/** The digest of the body bytes as received: equal to `bodyDigest` when they are canonical. */
export function rawBodyDigest(rawBody: Uint8Array): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

interface SigningParts {
  readonly keyId: string;
  readonly timestamp: number;
  readonly nonce: string;
}

export function signingStringForDigest(parts: SigningParts, digest: string): string {
  return [SIGNING_PREFIX, parts.keyId, String(parts.timestamp), parts.nonce, digest].join('\n');
}

export function signingString(parts: SigningParts & { readonly body: unknown }): string {
  return signingStringForDigest(parts, bodyDigest(parts.body));
}

export function computeSignature(secret: Uint8Array, signing: string): Buffer {
  return createHmac('sha256', secret).update(signing, 'utf8').digest();
}

/** Constant-time comparison of two MACs. Different lengths are false without comparing bytes. */
export function signaturesMatch(expected: Buffer, presented: Buffer): boolean {
  return (
    expected.length === SIGNATURE_BYTES &&
    presented.length === SIGNATURE_BYTES &&
    timingSafeEqual(expected, presented)
  );
}

/**
 * Keyed hash of one event as received, stored with it. Keyed with the device secret so the
 * platform cannot guess a worker reference from it, and so a reused `device_seq` with different
 * content is detected without storing the content twice.
 */
export function payloadHash(secret: Uint8Array, canonicalEvent: string): Buffer {
  return createHmac('sha256', secret).update('event\n').update(canonicalEvent, 'utf8').digest();
}
