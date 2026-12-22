import { z } from 'zod';
import { RequestValidationError } from '../errors/request-validation.error.js';

/** A keyset position in a list ordered by an instant, with the id as tie-breaker. */
export interface InstantPosition {
  readonly at: Date;
  readonly id: string;
}

export const encodeInstantCursor = ({ at, id }: InstantPosition): string =>
  Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');

export function decodeInstantCursor(cursor: string): InstantPosition {
  const [instant = '', id = ''] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(instant);
  // Four-digit years from 1: what a date can hold reaches far past what the database can.
  const year = at.getUTCFullYear();
  if (!(year >= 1 && year <= 9999) || !z.uuid().safeParse(id).success) {
    throw new RequestValidationError([{ path: 'cursor', message: 'CURSOR_INVALID' }]);
  }
  return { at, id };
}
