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

  it.each([
    ['/projects/مشروع', '/projects/%D9%85%D8%B4%D8%B1%D9%88%D8%B9'],
    ['/a b', '/a%20b'],
    ['/\u2028x', '/%E2%80%A8x'],
    ['/a\ud800b', '/a%EF%BF%BDb'],
  ])('percent-encodes what a header cannot carry: %j', (value, expected) => {
    expect(safeReturnTo(value)).toBe(expected);
  });

  it('applies the length limit to the encoded form', () => {
    expect(safeReturnTo(`/${'م'.repeat(400)}`)).toBe('/');
  });

  it.each(['//مشروع', '/مشروع\\x'])('still refuses %j after the encoding step', (value) => {
    expect(safeReturnTo(value)).toBe('/');
  });

  it('replaces a missing value with /', () => {
    expect(safeReturnTo(undefined)).toBe('/');
  });
});
