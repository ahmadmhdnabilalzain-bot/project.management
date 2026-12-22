import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { decodeInstantCursor, encodeInstantCursor } from './instant-cursor.js';

const ID = '12345678-1234-4123-8123-123456789012';
const cursorOf = (instant: string): string => Buffer.from(`${instant}|${ID}`).toString('base64url');

describe('an instant cursor', () => {
  it('brings back the position it was made from', () => {
    const position = { at: new Date('2026-12-22T10:11:12.345Z'), id: ID };

    expect(decodeInstantCursor(encodeInstantCursor(position))).toEqual(position);
  });

  it.each([
    'not-a-date',
    '0000-01-01T00:00:00.000Z',
    '-000001-01-01T00:00:00.000Z',
    '+010000-01-01T00:00:00.000Z',
    '+275760-09-13T00:00:00.000Z',
  ])('refuses %s, which the database cannot hold', (instant) => {
    let thrown: unknown;
    try {
      decodeInstantCursor(cursorOf(instant));
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RequestValidationError);
    expect(JSON.stringify(thrown)).toContain('CURSOR_INVALID');
  });
});
