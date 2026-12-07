/**
 * Value-pattern blocklist for exported attribute values (ADR-0018 O6, layer 2).
 *
 * The allow-list decides which KEYS may leave the process. This list is a second, independent
 * control on the VALUES of allowed keys: a value that looks like a credential or personal data
 * is dropped together with its attribute. It is defence in depth. The real control is that only
 * S0 values are ever put in an allowed attribute.
 *
 * Every pattern is linear (no nested quantifiers, no overlapping alternatives), so a hostile
 * value cannot cause catastrophic backtracking; the property tests include long inputs.
 */

interface BlockedPattern {
  readonly name: string;
  readonly pattern: RegExp;
  /** Attribute keys whose values this pattern does not apply to. */
  readonly exceptKeys?: readonly string[];
}

const IPV4_OCTET = '(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])';
const HEX_GROUP = '[0-9A-Fa-f]{1,4}';

/**
 * Only the start of a value is examined. An exported value is cut to 256 characters, so text
 * beyond this window can never leave the process, and the cap bounds the matching cost.
 */
const MATCH_WINDOW = 2_048;

const BLOCKED_PATTERNS: readonly BlockedPattern[] = [
  { name: 'bearer-token', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i },
  { name: 'basic-auth', pattern: /\bBasic\s+[A-Za-z0-9+/=]{8,}/i },
  // Three base64url segments, the first two starting with the JSON "{" prefix.
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/ },
  {
    name: 'email',
    pattern: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/,
  },
  // UAE numbers: +971 / 00971 with an optional trunk 0, or a local 0 + area or mobile prefix.
  {
    name: 'uae-phone',
    pattern: /(?:(?:\+|\b00)971[\s-]?0?|\b0)(?:[2-47-9]|5[0-9]|6)[\s-]?\d(?:[\s-]?\d){6}\b/,
  },
  // UAE IBAN (AE + 2 check digits + 19 digits), spaces allowed; generic IBAN shape as well.
  { name: 'iban', pattern: /\bAE\d{2}(?:[\s-]?\d){19}\b/i },
  { name: 'iban', pattern: /\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]){11,30}\b/ },
  // Emirates ID: 784, a 4-digit birth year, 7 digits and a check digit, with optional dashes or spaces.
  { name: 'emirates-id', pattern: /\b784[\s-]?[0-9]{4}[\s-]?[0-9]{7}[\s-]?[0-9]\b/ },
  // A client or user IP address is personal data (O6). `server.address` is the one exception: it
  // names server-side infrastructure (an outbound call's host), never a client. Every other
  // key, declared or not, is checked, so an `x-forwarded-for` value cannot slip into a span.
  {
    name: 'ipv4',
    pattern: new RegExp(`(?<![0-9.])${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}(?![0-9])`),
    exceptKeys: ['server.address'],
  },
  {
    // Full form (eight groups) or any form with `::`.
    name: 'ipv6',
    pattern: new RegExp(
      `(?<![0-9A-Fa-f:])(?:(?:${HEX_GROUP}:){7}${HEX_GROUP}|(?:${HEX_GROUP}:){1,7}:(?:${HEX_GROUP}(?::${HEX_GROUP}){0,6})?|::(?:${HEX_GROUP}(?::${HEX_GROUP}){0,6})?)(?![0-9A-Fa-f:])`,
    ),
    exceptKeys: ['server.address'],
  },
  // Presigned-URL signing parameters (AWS, Google, generic `Signature` and `sig`).
  {
    name: 'presigned-signature',
    pattern: /(?:^|[?&;\s"'])(?:X-Amz-[A-Za-z0-9-]+|X-Goog-Signature|Signature|sig)=[^&\s"']+/i,
  },
];

/** The name of the first pattern a value matches, or `undefined` when it is clean. */
export function blockedValuePattern(value: string, key?: string): string | undefined {
  const window = value.slice(0, MATCH_WINDOW);
  return BLOCKED_PATTERNS.find(
    ({ pattern, exceptKeys }) =>
      !(key !== undefined && exceptKeys?.includes(key) === true) && pattern.test(window),
  )?.name;
}

/** `key` is the attribute the value belongs to; a few patterns do not apply to some keys. */
export function isBlockedValue(value: string, key?: string): boolean {
  return blockedValuePattern(value, key) !== undefined;
}
