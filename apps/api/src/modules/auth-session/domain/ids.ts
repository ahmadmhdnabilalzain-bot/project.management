import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Bytes of randomness in a session id: 256 bits, above the 128-bit minimum of ASVS v5.0.0-7.2.3. */
const SESSION_ID_BYTES = 32;
/** `sessionRef` is the first 12 bytes of the session hash: 16 base64url characters. */
const SESSION_REF_BYTES = 12;

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** A new session id: 256 random bits as base64url. Placed only in the cookie (ADR-0011 D2). */
export function newSessionId(): string {
  return randomBytes(SESSION_ID_BYTES).toString('base64url');
}

/** Store keys use the hash of the id, so a key dump is not a set of usable session ids. */
export function sessionHash(sessionId: string): string {
  return sha256Hex(sessionId);
}

/** First 8 hex characters of the hash: safe to log and audit for troubleshooting (ADR-0011 D7). */
export function sidHashPrefix(hash: string): string {
  return hash.slice(0, 8);
}

/** The opaque handle the device list shows for a session; valid only inside one user's own set. */
export function sessionRefOf(hash: string): string {
  return Buffer.from(hash, 'hex').subarray(0, SESSION_REF_BYTES).toString('base64url');
}

/** Keyed hash of a client address, so events correlate without storing the address (PDPL, ADR-0011 D11). */
export function ipHashOf(ip: string, pepper: string): string {
  return createHmac('sha256', pepper).update(ip, 'utf8').digest('hex');
}

/** Constant-time string equality for secrets and state values: compares the two SHA-256 digests. */
export function timingSafeEqualStrings(left: string, right: string): boolean {
  const a = createHash('sha256').update(left, 'utf8').digest();
  const b = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(a, b);
}
