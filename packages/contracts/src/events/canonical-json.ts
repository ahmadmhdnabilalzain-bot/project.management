/**
 * JSON Canonicalization Scheme (RFC 8785): deterministic JSON text for signing.
 *
 * Producer and verifier of an event envelope both call this one function, so the
 * signed bytes are identical on both sides (ADR-0013 D3). Strings and numbers use
 * the ECMAScript serialisation the RFC mandates, which is what `JSON.stringify`
 * produces; object members are sorted by UTF-16 code units of their names.
 */
export class CanonicalJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalJsonError';
  }
}

function canonicalizeNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new CanonicalJsonError('NaN and Infinity cannot be canonicalised.');
  }
  return JSON.stringify(value);
}

function canonicalizeArray(items: readonly unknown[]): string {
  return `[${items.map((item) => canonicalizeJson(item)).join(',')}]`;
}

/** Orders member names by UTF-16 code units, as RFC 8785 section 3.2.3 requires. */
function compareCodeUnits(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function canonicalizeObject(record: object): string {
  const entries = Object.entries(record).sort(([left], [right]) => compareCodeUnits(left, right));
  const members = entries.map(
    ([key, member]) => `${JSON.stringify(key)}:${canonicalizeJson(member)}`,
  );
  return `{${members.join(',')}}`;
}

function canonicalizeObjectLike(value: object): string {
  return Array.isArray(value) ? canonicalizeArray(value) : canonicalizeObject(value);
}

export function canonicalizeJson(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    return canonicalizeNumber(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'object') {
    return canonicalizeObjectLike(value);
  }
  throw new CanonicalJsonError(`A ${typeof value} value cannot be canonicalised.`);
}
