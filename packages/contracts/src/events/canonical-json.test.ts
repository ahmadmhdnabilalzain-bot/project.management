import { describe, expect, it } from 'vitest';
import { CanonicalJsonError, canonicalizeJson } from './canonical-json.js';

// RFC 8785 section 3.2.2 numbers, kept as source text so the literals are visible.
const RFC_NUMBERS = [333333333.3333333, 1e30, 4.5, 2e-3, 0.000000000000000000000000001];
const RFC_MEMBER_COUNT = 7;

// Matches one `"key":"` member start of a flat string-valued object and captures the escaped key.
// Accepts `{"a":"x"}` -> a; does not match `{"a":1}` because the value is not a string.
// Tester: https://regex101.com/?regex=%22((%3F%3A%5B%5E%22%5C%5C%5D%7C%5C%5C.)*)%22%3A%22
const STRING_MEMBER = /"((?:[^"\\]|\\.)*)":"/g;

describe('canonicalizeJson (RFC 8785)', () => {
  it('matches the RFC 8785 section 3.2.2 example', () => {
    const input = {
      numbers: RFC_NUMBERS,
      string: '€$\u000f\u000aA\'B"\\\\"/',
      literals: [null, true, false],
    };

    expect(canonicalizeJson(input)).toBe(
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
        '"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
    );
  });

  it('sorts members by UTF-16 code units (RFC 8785 section 3.2.3 example)', () => {
    const input = {
      '€': 'Euro Sign',
      '\r': 'Carriage Return',
      דּ: 'Hebrew Letter Dalet With Dagesh',
      '1': 'One',
      '😀': 'Emoji: Grinning Face',
      '\u0080': 'Control',
      ö: 'Latin Small Letter O With Diaeresis',
    };

    const canonicalKeys = [...canonicalizeJson(input).matchAll(STRING_MEMBER)].map(
      (match) => JSON.parse(`"${match[1] ?? ''}"`) as string,
    );

    expect(canonicalKeys).toHaveLength(RFC_MEMBER_COUNT);
    expect(canonicalKeys).toEqual(['\r', '1', '\u0080', 'ö', '€', '😀', 'דּ']);
  });

  it('is independent of key insertion order and emits no whitespace', () => {
    expect(canonicalizeJson({ b: [1, { d: 1, c: 2 }], a: 'x' })).toBe(
      canonicalizeJson({ a: 'x', b: [1, { c: 2, d: 1 }] }),
    );
    expect(canonicalizeJson({ a: [1, 2], b: {} })).toBe('{"a":[1,2],"b":{}}');
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
    ['a function', () => 'x'],
    ['a bigint', BigInt(1)],
  ])('refuses a value JSON cannot carry (%s)', (_label, value) => {
    expect(() => canonicalizeJson({ value })).toThrow(CanonicalJsonError);
  });
});
