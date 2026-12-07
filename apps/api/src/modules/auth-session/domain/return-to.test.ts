import { describe, expect, it } from 'vitest';
import { safeReturnTo } from './return-to.js';

describe('safeReturnTo', () => {
  it.each(['/', '/projects/1', '/a?b=c#d'])('keeps the same-origin path %s', (path) => {
    expect(safeReturnTo(path)).toBe(path);
  });

  it.each([
    ['a protocol-relative URL', '//evil.test'],
    ['an absolute URL', 'https://evil.test'],
    ['a backslash path', '/\\evil'],
    ['a scheme-less host', 'evil.test/x'],
    ['an empty value', ''],
    ['a newline', '/a\nSet-Cookie: x=1'],
    ['a NUL byte', '/a\u0000'],
    ['an over-long path', `/${'a'.repeat(2_048)}`],
  ])('replaces %s with /', (_label, value) => {
    expect(safeReturnTo(value)).toBe('/');
  });

  it('replaces a missing value with /', () => {
    expect(safeReturnTo(undefined)).toBe('/');
  });
});
