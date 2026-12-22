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
  if (Number.isNaN(at.getTime()) || !z.uuid().safeParse(id).success) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  return { at, id };
}
