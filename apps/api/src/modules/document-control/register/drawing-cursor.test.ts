import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { decodeDrawingCursor, encodeDrawingCursor } from './drawing-cursor.js';

const position = { updatedAt: '2026-12-22T10:11:12.123456Z', number: 'MT1-ARC|0001' };
const encoded = (text: string) => Buffer.from(text).toString('base64url');

describe('the drawing register cursor', () => {
  it('keeps the microseconds and a number holding the separator', () => {
    expect(decodeDrawingCursor(encodeDrawingCursor(position))).toEqual(position);
  });

  it.each([
    ['nothing readable', '%%%'],
    ['no number', encoded('2026-12-22T10:11:12.123456Z|')],
    ['no time', encoded('|MT1')],
    ['a day that does not exist', encoded('2026-02-30T10:11:12.123456Z|MT1')],
    ['year zero', encoded('0000-01-01T00:00:00.000000Z|MT1')],
    ['a NUL in the number', encoded('2026-12-22T10:11:12.123456Z|a\u0000b')],
    ['a number longer than any', encoded(`2026-12-22T10:11:12.123456Z|${'x'.repeat(201)}`)],
  ])('refuses %s as CURSOR_INVALID', (_name, cursor) => {
    expect(() => decodeDrawingCursor(cursor)).toThrow(RequestValidationError);
  });
});
