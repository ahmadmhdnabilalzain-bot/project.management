import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Request signing for the HMAC tier (ADR-0010 D1, "HMAC tier", design 06 section 4). The device sends:
 *
 *   X-Device-Id        the device's UUID (shown once, at enrolment)
 *   X-Device-Created   Unix seconds when the device signed the batch
 *   X-Device-Nonce     16 to 64 characters of [A-Za-z0-9_-], unique per request
 *   Content-Digest     sha-256=:<base64 SHA-256 of the exact request body bytes>:
 *   X-Device-Signature base64url(HMAC-SHA256(secret, signingString))
 *
 * `signingString` is six lines joined by "\n": the prefix, then the device id, the batch id (from
 * the body), `created`, the nonce and the digest value (base64):
 *
 *   pm-attendance-ingest-v2
 *   <deviceId>
 *   <batchId>
 *   <created>
 *   <nonce>
 *   <base64 SHA-256 of the body bytes>
 *
 * The digest is of the bytes as received, not of a re-serialised object, so the server checks
 * exactly what the device signed. The server first recomputes the digest from the body and compares it
 * with the header (a tampered body fails there), then compares the MAC. There is NO time-based
 * rejection: a batch with a valid signature is accepted whatever its `created`, because an offline
 * device uploads old batches. Replay is stopped by the unique inbox key (device, seq) and the
 * stored payload hash, and clock skew is flagged on the event, never an authentication failure.
 */
export const SIGNING_PREFIX = 'pm-attendance-ingest-v2';

export const DEVICE_HEADERS = {
  deviceId: 'x-device-id',
  created: 'x-device-created',
  nonce: 'x-device-nonce',
  contentDigest: 'content-digest',
  signature: 'x-device-signature',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const CREATED_PATTERN = /^[0-9]{1,12}$/;
/** HMAC-SHA256 is 32 bytes: 43 base64url characters without padding. */
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** RFC 9530: `sha-256=:<base64>:` (a SHA-256 value is 32 bytes: 44 base64 characters with padding). */
const DIGEST_PATTERN = /^sha-256=:([A-Za-z0-9+/]{43}=):$/;
const SIGNATURE_BYTES = 32;

export interface SignatureHeaders {
  /** Lower-case, as the verifier looks the device up and the MAC covers it. */
  readonly deviceId: string;
  readonly created: number;
  readonly nonce: string;
  /** The base64 digest value from `Content-Digest`. */
  readonly digest: string;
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
  const deviceId = single(headers[DEVICE_HEADERS.deviceId]);
  const created = single(headers[DEVICE_HEADERS.created]);
  const nonce = single(headers[DEVICE_HEADERS.nonce]);
  const contentDigest = single(headers[DEVICE_HEADERS.contentDigest]);
  const signature = single(headers[DEVICE_HEADERS.signature]);
  if (
    deviceId === null ||
    created === null ||
    nonce === null ||
    contentDigest === null ||
    signature === null
  ) {
    return null;
  }
  const digest = DIGEST_PATTERN.exec(contentDigest)?.[1];
  const id = deviceId.toLowerCase();
  if (
    digest === undefined ||
    !UUID.test(id) ||
    !CREATED_PATTERN.test(created) ||
    !NONCE_PATTERN.test(nonce) ||
    !SIGNATURE_PATTERN.test(signature)
  ) {
    return null;
  }
  return {
    deviceId: id,
    created: Number(created),
    nonce,
    digest,
    signature: Buffer.from(signature, 'base64url'),
  };
}

/** Base64 SHA-256 of the exact body bytes: the value a device puts in `Content-Digest`. */
export function bodyDigest(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('base64');
}

/** Constant-time comparison of two digest strings. Different lengths are false. */
export function digestsMatch(expected: string, presented: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(presented, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signingString(parts: {
  readonly deviceId: string;
  readonly batchId: string;
  readonly created: number;
  readonly nonce: string;
  readonly digest: string;
}): string {
  return [
    SIGNING_PREFIX,
    parts.deviceId,
    parts.batchId,
    String(parts.created),
    parts.nonce,
    parts.digest,
  ].join('\n');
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
