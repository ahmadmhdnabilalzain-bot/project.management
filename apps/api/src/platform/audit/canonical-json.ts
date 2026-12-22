import { createHash } from 'node:crypto';

/**
 * Canonical JSON for hashing (the audit chain and the before/after state
 * hashes). Output is a pure function of the value, so equal values always
 * hash equally. The rules, which follow RFC 8785 (JCS) where it speaks:
 *
 * - Object keys are sorted by UTF-16 code unit, with no duplicates by construction.
 * - No insignificant whitespace.
 * - Strings use the JSON escapes of `JSON.stringify` (RFC 8785 section 3.2.2.2): only
 *   `"`, `\`, control characters and lone surrogates are escaped. No Unicode
 *   normalisation is applied: the caller owns the text it passes.
 * - Numbers must be finite. They are written with the ECMAScript number-to-string
 *   rules (RFC 8785 section 3.2.2.3), and `-0` is written as `0`.
 *   `NaN` and `Infinity` throw. Money and other exact values belong in integers
 *   (`<name>_minor`) or in strings, never in floats.
 * - `Date` values become ISO 8601 UTC with millisecond precision (`2026-12-07T09:30:00.000Z`).
 *   An invalid date throws.
 * - `null`, booleans, strings, arrays and plain objects are accepted. `undefined`,
 *   `bigint`, functions, symbols and class instances throw: absence must be
 *   written explicitly as `null`, so two writers cannot disagree on it.
 * - The text is encoded as UTF-8 when hashed.
 */
export class CanonicalJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalJsonError';
  }
}

export const MAX_DEPTH = 32;

export function canonicalJson(value: unknown): string {
  return serialise(value, 0, '$');
}

/** Lowercase hex SHA-256 of the UTF-8 text. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** SHA-256 of the canonical JSON of a state (the `before_hash` and `after_hash` rule). */
export function hashState(state: unknown): string {
  return sha256Hex(canonicalJson(state));
}

function serialise(value: unknown, depth: number, path: string): string {
  if (depth > MAX_DEPTH) {
    throw new CanonicalJsonError(`${path}: nesting is deeper than ${String(MAX_DEPTH)} levels`);
  }
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new CanonicalJsonError(`${path}: number is not finite`);
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'object') {
    return serialiseObject(value, depth, path);
  }
  throw new CanonicalJsonError(`${path}: ${typeof value} is not allowed`);
}

function serialiseObject(value: object, depth: number, path: string): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new CanonicalJsonError(`${path}: invalid date`);
    }
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    const items = (value as unknown[]).map((item, index) =>
      serialise(item, depth + 1, `${path}[${String(index)}]`),
    );
    return `[${items.join(',')}]`;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new CanonicalJsonError(`${path}: only plain objects, arrays and dates are allowed`);
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    compareCodeUnits(a, b),
  );
  const members = entries.map(
    ([key, member]) => `${JSON.stringify(key)}:${serialise(member, depth + 1, `${path}.${key}`)}`,
  );
  return `{${members.join(',')}}`;
}

/** UTF-16 code-unit order, the order RFC 8785 requires (not locale order). */
function compareCodeUnits(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
