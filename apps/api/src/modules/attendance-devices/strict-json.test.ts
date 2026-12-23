import { describe, expect, it } from 'vitest';
import { StrictJsonError, parseStrictJson } from './strict-json.js';

const parse = (text: string) => parseStrictJson(Buffer.from(text, 'utf8'));

describe('parseStrictJson: accepts one clean JSON value', () => {
  it('reads objects, arrays, strings, numbers and literals like JSON.parse', () => {
    const text =
      '{ "a": [1, -2, 3.5, 1e2, true, false, null], "b": "x\\n\\u00e9\\ud83d\\ude00", "c": {} }';

    expect(parse(text)).toEqual(JSON.parse(text));
  });

  it('keeps a member named __proto__ as an own property, never the prototype', () => {
    const value = parse('{"__proto__": {"x": 1}}') as Record<string, unknown>;

    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(['__proto__']);
  });

  it('allows surrounding whitespace', () => {
    expect(parse(' \n{"a":1}\t ')).toEqual({ a: 1 });
  });
});

describe('parseStrictJson: refuses what would let two readers see two messages', () => {
  it.each([
    ['a repeated member name', '{"direction":"in","direction":"out"}'],
    [
      'a repeated member name at the top level of a batch',
      '{"batchId":"a","events":[],"batchId":"b"}',
    ],
    ['a repeated member name inside an event', '{"events":[{"direction":"in","direction":"out"}]}'],
    ['a repeated member name written with an escape', '{"a":1,"\\u0061":2}'],
    ['an integer beyond the safe range (the seq case)', '{"seq":9007199254740993}'],
    ['a negative integer beyond the safe range', '{"seq":-9007199254740993}'],
    ['a lone high surrogate escape', '{"a":"\\ud83d"}'],
    ['a lone low surrogate escape', '{"a":"\\ude00"}'],
    ['a high surrogate followed by a non-surrogate', '{"a":"\\ud83dx"}'],
    ['a bad escape', '{"a":"\\q"}'],
    ['a control character in a string', '{"a":"x\u0001"}'],
    ['a trailing comma', '{"a":1,}'],
    ['content after the value', '{"a":1} {"b":2}'],
    ['a single quote string', "{'a':1}"],
    ['an empty body', ''],
    ['a number with a leading zero', '{"a":01}'],
    ['NaN', '{"a":NaN}'],
    ['a number out of range', '{"a":1e999}'],
  ])('refuses %s', (_label, text) => {
    expect(() => parse(text)).toThrow(StrictJsonError);
  });

  it('refuses invalid UTF-8 and a byte order mark', () => {
    expect(() => parseStrictJson(Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]))).toThrow(
      StrictJsonError,
    );
    expect(() => parseStrictJson(Buffer.from('﻿{"a":1}', 'utf8'))).toThrow(StrictJsonError);
    // An encoded surrogate (CESU-8) is invalid UTF-8.
    expect(() => parseStrictJson(Buffer.from([0x22, 0xed, 0xa0, 0xbd, 0x22]))).toThrow(
      StrictJsonError,
    );
  });

  it('refuses nesting beyond the cap', () => {
    expect(() => parse('['.repeat(40) + ']'.repeat(40))).toThrow(StrictJsonError);
    expect(() => parse('['.repeat(30) + ']'.repeat(30))).not.toThrow();
  });

  it('accepts the largest safe integer exactly', () => {
    expect(parse('{"seq":9007199254740991}')).toEqual({ seq: 9007199254740991 });
  });
});

describe('parseStrictJson: refuses a number that a double cannot hold exactly', () => {
  it.each([
    ['an unsafe integer written with a fraction', '{"seq":9007199254740993.0}'],
    ['an unsafe integer written with an exponent', '{"seq":9.007199254740993e15}'],
    ['a fraction that rounds to one', '{"seq":1.0000000000000001}'],
    ['a value that underflows to zero', '{"seq":1e-400}'],
    ['a long run of digits', `{"seq":1.${'0'.repeat(20_000)}1}`],
  ])('refuses %s', (_label, text) => {
    expect(() => parse(text)).toThrow(StrictJsonError);
  });

  it.each(['1.0', '1.50', '-0', '-0.0', '0e9999', '0.1', '1e2', '12.5e-1', '1E+300'])(
    'reads %s as JSON.parse does',
    (text) => {
      expect(parse(text)).toBe(JSON.parse(text));
    },
  );
});
