import { z } from 'zod';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * Keyset position of a reference list, opaque to clients. Not signed (conventions 2.2), for the
 * reason the notification feed gives: each list has one fixed order and every row of it is visible
 * to whoever may call the route, so a forged cursor only moves the caller inside their own list.
 */
export const encodeCursor = (key: readonly (string | number)[]): string =>
  Buffer.from(JSON.stringify(key)).toString('base64url');

export function decodeCursor<T>(cursor: string, shape: z.ZodType<T>): T {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    value = undefined; // Refused below, with the same answer as a wrong shape.
  }
  const parsed = shape.safeParse(value);
  if (!parsed.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return parsed.data;
}

/** Turns `limit + 1` rows into one page and the cursor of the next. */
export function pageOf<T>(
  rows: readonly T[],
  limit: number,
  keyOfRow: (row: T) => readonly (string | number)[],
): { readonly data: T[]; readonly page: { limit: number; nextCursor: string | null } } {
  const data = rows.slice(0, limit);
  const last = data.at(-1);
  const nextCursor =
    rows.length > limit && last !== undefined ? encodeCursor(keyOfRow(last)) : null;
  return { data, page: { limit, nextCursor } };
}
