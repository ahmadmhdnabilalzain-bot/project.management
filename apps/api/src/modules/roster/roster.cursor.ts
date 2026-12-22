import { z } from 'zod';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * The position in the roster: the id of the last assignment shown, opaque to clients. It carries no
 * name, since a cursor travels in URLs. It is not signed: row security limits every row to the
 * caller, so a forged cursor only moves the caller inside their own list.
 */
const PREFIX = 'v1:';
const position = z.uuid();

export const encodeRosterCursor = (projectPersonId: string): string =>
  Buffer.from(`${PREFIX}${projectPersonId}`).toString('base64url');

export function decodeRosterCursor(cursor: string): string {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const id = position.safeParse(text.startsWith(PREFIX) ? text.slice(PREFIX.length) : null);
  if (!id.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return id.data;
}
