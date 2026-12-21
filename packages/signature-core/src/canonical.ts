import { SignatureCoreError } from './errors.js';

/**
 * RFC 8785 (JSON Canonicalization Scheme), implemented here instead of adopted.
 *
 * Why not a library: JCS is about 60 lines on top of ECMAScript, whose
 * `Number.prototype.toString` and `JSON.stringify` string escaping are exactly
 * what RFC 8785 §3.2.2 prescribes, and whose default string sort is the UTF-16
 * code-unit order that §3.2.3 requires. A dependency would add supply-chain
 * surface to the evidence path for no gain. The RFC's own vectors are tested.
 *
 * Stricter than the RFC where the evidence needs it: `undefined`, non-finite
 * numbers, lone surrogates, non-plain objects and deep nesting all throw, so a
 * value never canonicalises differently from what the caller meant.
 */

const MAX_DEPTH = 32;

function fail(message: string): never {
  throw new SignatureCoreError('CANONICALIZATION_FAILED', message);
}

function assertWellFormed(text: string, where: string): void {
  if (!text.isWellFormed()) {
    fail(`${where} contains a lone surrogate, which is not valid I-JSON`);
  }
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function serializeString(text: string, where: string): string {
  assertWellFormed(text, where);
  return JSON.stringify(text);
}

function serializeNumber(value: number): string {
  if (!Number.isFinite(value)) {
    fail('numbers must be finite (NaN and Infinity have no JSON form)');
  }
  return JSON.stringify(value);
}

function serializeArray(items: readonly unknown[], path: string, depth: number): string {
  // Array.from visits holes, which `map` would skip and `join` would print as nothing.
  const parts = Array.from(items, (item, index) =>
    serialize(item, `${path}[${String(index)}]`, depth + 1),
  );
  return `[${parts.join(',')}]`;
}

function serializeObject(record: Record<string, unknown>, path: string, depth: number): string {
  const parts = Object.keys(record)
    .sort()
    .map((key) => {
      const keyPath = `${path}.${key}`;
      return `${serializeString(key, `key at ${keyPath}`)}:${serialize(record[key], keyPath, depth + 1)}`;
    });
  return `{${parts.join(',')}}`;
}

function serialize(value: unknown, path: string, depth: number): string {
  if (depth > MAX_DEPTH) {
    fail(`nesting deeper than ${String(MAX_DEPTH)} at ${path}`);
  }
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      return serializeNumber(value);
    case 'string':
      return serializeString(value, path);
    case 'object':
      break;
    default:
      return fail(`unsupported ${typeof value} at ${path}`);
  }
  if (Array.isArray(value)) {
    return serializeArray(value as readonly unknown[], path, depth);
  }
  if (!isPlainObject(value)) {
    return fail(`only plain objects, arrays and primitives are allowed at ${path}`);
  }
  return serializeObject(value as Record<string, unknown>, path, depth);
}

/** The RFC 8785 text of `value`. Throws `SignatureCoreError` (`CANONICALIZATION_FAILED`). */
export function canonicalize(value: unknown): string {
  return serialize(value, '$', 0);
}

/** The RFC 8785 text of `value` as UTF-8 bytes: what is hashed and signed. */
export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
