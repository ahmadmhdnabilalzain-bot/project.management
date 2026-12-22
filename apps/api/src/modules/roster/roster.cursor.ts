import { z } from 'zod';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * The position in a roster list, opaque to clients: the last assignment id or trade code shown. It
 * carries no name, since a cursor travels in URLs. It is not signed: row security limits every row
 * to the caller, so a forged cursor only moves the caller inside their own list.
 */
const PREFIX = 'v1:';

export const encodeRosterCursor = (position: string): string =>
  Buffer.from(`${PREFIX}${position}`).toString('base64url');

export function decodeRosterCursor(cursor: string, position: z.ZodType<string> = z.uuid()): string {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const value = position.safeParse(text.startsWith(PREFIX) ? text.slice(PREFIX.length) : null);
  if (!value.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return value.data;
}
