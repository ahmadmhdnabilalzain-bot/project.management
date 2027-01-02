import { z } from 'zod';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * The place of the chart list: the last code of the page, opaque to clients. Not signed (API
 * conventions 2.2): every row is one the caller may read, so a forged cursor only moves them
 * inside their own chart.
 */
export const encodeAccountCursor = (code: string): string =>
  Buffer.from(code).toString('base64url');

export function decodeAccountCursor(cursor: string): string {
  const code = Buffer.from(cursor, 'base64url').toString('utf8');
  const parsed = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,19}$/)
    .safeParse(code);
  if (!parsed.success) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return parsed.data;
}
