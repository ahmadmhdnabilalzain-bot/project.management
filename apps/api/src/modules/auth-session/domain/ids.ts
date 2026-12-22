import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';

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

const MAPPED_IPV4_PREFIX = '0:0:0:0:0:ffff';

/**
 * The unit limits and events count: an IPv4 address, also when written IPv4-mapped, or the /64 of
 * an IPv6 address, since one subscriber holds a whole /64. Anything else is returned unchanged.
 */
function callerNetworkOf(ip: string): string {
  const [address = ''] = ip.split('%');
  if (!isIPv6(address)) return ip;
  // The URL parser gives one canonical hex spelling, with at most one `::`.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [head = '', tail] = canonical.split('::');
  const groups = (part: string): string[] => (part === '' ? [] : part.split(':'));
  const left = groups(head);
  const right = groups(tail ?? '');
  const zeros = Array<string>(8 - left.length - right.length).fill('0');
  const full = [...left, ...zeros, ...right];
  if (full.slice(0, 6).join(':') === MAPPED_IPV4_PREFIX) {
    return full
      .slice(6)
      .flatMap((group) => {
        const value = Number.parseInt(group, 16);
        return [value >> 8, value & 0xff];
      })
      .join('.');
  }
  return `${full.slice(0, 4).join(':')}::/64`;
}

/**
 * Keyed hash of a caller's network, so events correlate without storing the address (PDPL,
 * ADR-0011 D11).
 */
export function ipHashOf(ip: string, pepper: string): string {
  return createHmac('sha256', pepper).update(callerNetworkOf(ip), 'utf8').digest('hex');
}

/** Constant-time string equality for secrets and state values: compares the two SHA-256 digests. */
export function timingSafeEqualStrings(left: string, right: string): boolean {
  const a = createHash('sha256').update(left, 'utf8').digest();
  const b = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(a, b);
}
