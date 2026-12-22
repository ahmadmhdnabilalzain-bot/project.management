import { z } from 'zod';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';

/**
 * The position in the feed, opaque to clients. It is not signed (conventions 2.2): the feed has
 * one fixed order and no filters, and every row is already limited to the caller, so a forged
 * cursor only moves the caller inside their own feed.
 */
const PREFIX = 'v1:';
const position = z.coerce.number().int().positive();

export const encodeFeedCursor = (seq: number): string =>
  Buffer.from(`${PREFIX}${String(seq)}`).toString('base64url');

export function decodeFeedCursor(cursor: string): number {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const seq = position.safeParse(text.startsWith(PREFIX) ? text.slice(PREFIX.length) : null);
  if (!seq.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return seq.data;
}
