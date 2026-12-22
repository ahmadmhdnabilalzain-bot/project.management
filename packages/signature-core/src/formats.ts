import { z } from 'zod';

/**
 * Canonical string forms the design requires inside signed JSON (section 4.1):
 * lowercase UUIDs, lowercase hex digests, RFC 3339 UTC instants with whole
 * milliseconds, and NFC strings. Anything else is rejected, never rewritten, so
 * building and verifying stay exact inverses.
 */

export const lowercaseUuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'lowercase UUID');

export const sha256HexString = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase SHA-256 hex');

export const utcInstant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'RFC 3339 UTC with milliseconds')
  .refine((value) => {
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
  }, 'a real calendar instant');

export const nfcText = (maxLength: number): z.ZodString =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .refine(isNfcWellFormed, 'Unicode NFC text without lone surrogates');

export const keyToken = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'lowercase snake_case token');

export const nonNegativeInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

function isNfcWellFormed(value: string): boolean {
  return value.isWellFormed() && value.normalize('NFC') === value;
}

/** Milliseconds since the epoch for a value that already passed `utcInstant`. */
export function instantMillis(instant: string): number {
  return new Date(instant).getTime();
}
