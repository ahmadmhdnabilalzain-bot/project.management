import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { decodeEventCursor, encodeEventCursor } from './attendance-event.cursor.js';

describe('the attendance event cursor', () => {
  it('gives back the position it was made from', () => {
    const position = {
      deviceTime: new Date('2026-12-22T04:14:59.123Z'),
      id: '00000000-0000-4000-8000-000000000001',
    };

    expect(decodeEventCursor(encodeEventCursor(position))).toEqual(position);
  });

  it.each(['', 'not a cursor', Buffer.from('v1|yesterday|x').toString('base64url')])(
    'refuses %o',
    (cursor) => {
      expect(() => decodeEventCursor(cursor)).toThrow(RequestValidationError);
    },
  );
});
