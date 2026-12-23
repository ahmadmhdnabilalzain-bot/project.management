import { z } from 'zod';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

const SEPARATOR = '|';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The keyset position of the register: newest first, the id breaking ties. */
export interface SubmittalPosition {
  readonly createdAt: Date;
  readonly id: string;
}

export function encodeSubmittalCursor({ createdAt, id }: SubmittalPosition): string {
  return Buffer.from(`${createdAt.toISOString()}${SEPARATOR}${id}`).toString('base64url');
}

/** Postgres takes no year zero and the register none before the product: what we encode, we accept. */
const ISO_INSTANT = /^2\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** An invalid cursor is a client error (400, `CURSOR_INVALID`), never a database error. */
export function decodeSubmittalCursor(cursor: string): SubmittalPosition {
  const [iso = '', id = '', ...rest] = Buffer.from(cursor, 'base64url')
    .toString('utf8')
    .split(SEPARATOR);
  const createdAt = new Date(iso);
  if (
    rest.length > 0 ||
    !UUID.test(id) ||
    !ISO_INSTANT.test(iso) ||
    Number.isNaN(createdAt.getTime()) ||
    createdAt.toISOString() !== iso
  ) {
    throw RequestValidationError.fromZod(
      new z.ZodError([{ code: 'custom', path: ['cursor'], message: 'CURSOR_INVALID' }]),
    );
  }
  return { createdAt, id };
}
