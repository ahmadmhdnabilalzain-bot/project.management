import { z } from 'zod';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * The position in the event list, opaque to clients: the id of the last event shown. Ids sort by
 * device time, so it is all the next page needs.
 *
 * Not signed yet. RULINGS section 28 signs list cursors with a key derived by HKDF; part 2 of M04-3a
 * builds that shared signer, and this cursor moves to it then. Until then the list holds only the
 * caller's own grants, so a forged cursor only moves the caller inside their own list.
 */
const position = z.tuple([z.literal('v1'), z.uuid()]);

export const encodeEventCursor = (id: string): string =>
  Buffer.from(`v1|${id}`).toString('base64url');

export function decodeEventCursor(cursor: string): string {
  const parts = position.safeParse(Buffer.from(cursor, 'base64url').toString('utf8').split('|'));
  if (!parts.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return parts.data[1];
}
