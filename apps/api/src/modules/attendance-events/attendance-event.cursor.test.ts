import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { decodeEventCursor, encodeEventCursor } from './attendance-event.cursor.js';

describe('the attendance event cursor', () => {
  it('gives back the id it was made from', () => {
    const id = '019b4a3c-5f10-7000-8000-000000000001';

    expect(decodeEventCursor(encodeEventCursor(id))).toBe(id);
  });

  it.each(['', 'not a cursor', Buffer.from('v1|not-an-id').toString('base64url')])(
    'refuses %o',
    (cursor) => {
      expect(() => decodeEventCursor(cursor)).toThrow(RequestValidationError);
    },
  );
});
