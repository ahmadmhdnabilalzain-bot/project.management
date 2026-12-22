import { IdempotencyKeyInvalidError, IdempotencyKeyRequiredError } from './idempotency.errors.js';

/**
 * `Idempotency-Key: "<value>"` (docs/api/conventions.md section 4.1). The value
 * is an RFC 9651 Structured Field String, so it is quoted. 8 to 64 characters
 * from `[A-Za-z0-9._~-]`. Clients send a fresh UUIDv4 per logical operation.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
const KEY_PATTERN = /^"([A-Za-z0-9._~-]{8,64})"$/;

/**
 * What the route contract declares (section 4.2). The contract, not the
 * request, decides: a key sent to a route that declares nothing is never read.
 */
export type IdempotencyMode = 'required' | 'optional';

/**
 * Returns the key, or `undefined` when an optional route got none.
 * Absent on a required route is `IDEMPOTENCY_KEY_REQUIRED`; present but
 * malformed (or repeated) is `IDEMPOTENCY_KEY_INVALID` on any declaring route.
 */
export function parseIdempotencyKey(
  header: string | readonly string[] | undefined,
  mode: 'required',
): string;
export function parseIdempotencyKey(
  header: string | readonly string[] | undefined,
  mode: IdempotencyMode,
): string | undefined;
export function parseIdempotencyKey(
  header: string | readonly string[] | undefined,
  mode: IdempotencyMode,
): string | undefined {
  if (header === undefined) {
    if (mode === 'required') {
      throw new IdempotencyKeyRequiredError();
    }
    return undefined;
  }
  if (typeof header !== 'string') {
    throw new IdempotencyKeyInvalidError();
  }
  const match = KEY_PATTERN.exec(header.trim());
  if (match?.[1] === undefined) {
    throw new IdempotencyKeyInvalidError();
  }
  return match[1];
}

/** A short, non-reversible label for logs. Keys are never logged in full (they are replay credentials). */
export function redactKey(value: string): string {
  return `${value.slice(0, 4)}…(${String(value.length)})`;
}
