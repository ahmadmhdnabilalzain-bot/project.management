import { describe, expect, it } from 'vitest';
import { decodeSubmittalCursor, encodeSubmittalCursor } from './submittal.cursor.js';

const ID = '11111111-1111-4111-8111-111111111111';
const raw = (text: string) => Buffer.from(text).toString('base64url');

describe('submittal register cursor', () => {
  it('reads back what it encodes', () => {
    const position = { createdAt: new Date('2026-12-01T08:00:00.123Z'), id: ID };

    expect(decodeSubmittalCursor(encodeSubmittalCursor(position))).toEqual(position);
  });

  it.each([
    ['an extreme year', `+275000-01-01T00:00:00.000Z|${ID}`],
    ['year zero', `0000-01-01T00:00:00.000Z|${ID}`],
    ['a rolled-over date', `2026-02-30T00:00:00.000Z|${ID}`],
    ['another date form', `2026-12-01|${ID}`],
    ['an id that is not a uuid', '2026-12-01T08:00:00.000Z|1'],
    ['an extra part', `2026-12-01T08:00:00.000Z|${ID}|x`],
    ['no separator', 'abc'],
  ])('refuses %s as CURSOR_INVALID', (_name, text) => {
    expect(() => decodeSubmittalCursor(raw(text))).toThrow(
      expect.objectContaining({
        status: 400,
        fieldErrors: [{ path: 'cursor', message: 'CURSOR_INVALID' }],
      }),
    );
  });
});
