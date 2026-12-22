import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

/** A position in the register's order: newest update first, then by number. */
export interface DrawingPosition {
  /** UTC with microseconds, as the database holds it: milliseconds would skip rows. */
  readonly updatedAt: string;
  readonly number: string;
}

const INSTANT = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const MAX_REF_LENGTH = 200;

export const encodeDrawingCursor = ({ updatedAt, number }: DrawingPosition): string =>
  Buffer.from(`${updatedAt}|${number}`).toString('base64url');

export function decodeDrawingCursor(cursor: string): DrawingPosition {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const split = text.indexOf('|');
  const updatedAt = text.slice(0, split);
  const number = text.slice(split + 1);
  if (split < 0 || !isInstant(updatedAt) || !isNumber(number)) {
    throw new RequestValidationError([{ path: 'cursor', message: 'CURSOR_INVALID' }]);
  }
  return { updatedAt, number };
}

/** A day that does not exist rolls over in `Date`, and the database would refuse it with a 500. */
function isInstant(value: string): boolean {
  if (!INSTANT.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value.slice(0, 23));
}

const isNumber = (value: string): boolean =>
  value.length > 0 && value.length <= MAX_REF_LENGTH && !value.includes('\u0000');
