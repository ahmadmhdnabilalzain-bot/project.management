import { SUBMITTAL_ERROR_REASONS, SubmittalError } from './submittal.errors.js';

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

/** An invalid cursor is a client error (400), never a database error. */
export function decodeSubmittalCursor(cursor: string): SubmittalPosition {
  const [iso, id, ...rest] = Buffer.from(cursor, 'base64url').toString('utf8').split(SEPARATOR);
  const createdAt = new Date(iso ?? '');
  if (rest.length > 0 || id === undefined || !UUID.test(id) || Number.isNaN(createdAt.getTime())) {
    throw new SubmittalError(
      SUBMITTAL_ERROR_REASONS.cursorInvalid,
      'The cursor is not valid. Start again without it.',
    );
  }
  return { createdAt, id };
}
