import { z } from 'zod';
import { EARLIEST_ATTENDANCE_YEAR } from '../../platform/database/schema/index.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * The position in the event list, opaque to clients: time and id of the last event shown.
 *
 * Not signed yet. RULINGS section 28 signs list cursors with a key derived by HKDF; part 2 of M04-3a
 * builds that shared signer, and this cursor moves to it then. Until then row security limits every
 * row to the caller, so a forged cursor only moves the caller inside their own list.
 */
export interface EventPosition {
  readonly deviceTime: Date;
  readonly id: string;
}

const time = z.iso
  .datetime()
  .refine((value) => Number(value.slice(0, 4)) >= EARLIEST_ATTENDANCE_YEAR);
const position = z.tuple([z.literal('v1'), time, z.uuid()]);

export const encodeEventCursor = ({ deviceTime, id }: EventPosition): string =>
  Buffer.from(`v1|${deviceTime.toISOString()}|${id}`).toString('base64url');

export function decodeEventCursor(cursor: string): EventPosition {
  const parts = position.safeParse(Buffer.from(cursor, 'base64url').toString('utf8').split('|'));
  if (!parts.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return { deviceTime: new Date(parts.data[1]), id: parts.data[2] };
}
