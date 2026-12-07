import { describe, expect, it } from 'vitest';
import { canonicalJson, CanonicalJsonError, hashState, sha256Hex } from './canonical-json.js';

describe('canonicalJson golden vectors', () => {
  // Expected values come from an independent implementation (Python json with
  // sorted keys and compact separators), not from this module.
  it('sorts keys and writes no whitespace', () => {
    const text = canonicalJson({ b: 1, a: [true, null, 'x'] });

    expect(text).toBe('{"a":[true,null,"x"],"b":1}');
    expect(sha256Hex(text)).toBe(
      '54a65415ad370228851a1da4b31b6fd42dc58b19a50d35cae759325f7388ce64',
    );
  });

  it('sorts nested keys and writes numbers the ECMAScript way', () => {
    const text = canonicalJson({ z: { y: 1.5, x: -2 } });

    expect(text).toBe('{"z":{"x":-2,"y":1.5}}');
    expect(sha256Hex(text)).toBe(
      '8991a8a32415f8c6f1621811531eadcf664d934fa4c08c2b79e6c97c932c0ce4',
    );
  });

  it('hashes an empty object', () => {
    expect(hashState({})).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
  });

  it('hashes state objects (the before_hash and after_hash rule)', () => {
    expect(hashState({ status: 'draft' })).toBe(
      'b4bcf6615087d4f7605a0a1331bd7c801f4f9385675342d00160ac556c65a8a1',
    );
  });
});

describe('canonicalJson rules', () => {
  it('is independent of key insertion order', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('keeps array order', () => {
    expect(canonicalJson([2, 1])).toBe('[2,1]');
  });

  it('writes dates as ISO 8601 UTC with milliseconds', () => {
    expect(canonicalJson({ at: new Date('2026-12-07T13:30:00+04:00') })).toBe(
      '{"at":"2026-12-07T09:30:00.000Z"}',
    );
  });

  it('writes negative zero as zero', () => {
    expect(canonicalJson(-0)).toBe('0');
  });

  it('escapes quotes, backslashes and control characters, and leaves other text as UTF-8', () => {
    expect(canonicalJson('é"\\\n')).toBe('"é\\"\\\\\\n"');
  });

  it('sorts keys by UTF-16 code unit, not by locale', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3 })).toBe('{"B":2,"a":3,"b":1}');
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
    ['a bigint', 1n],
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
    ['an invalid date', new Date('nope')],
    ['a Map', new Map()],
    ['a class instance', new URL('https://example.test')],
  ])('rejects %s', (_label, value) => {
    expect(() => canonicalJson(value)).toThrow(CanonicalJsonError);
  });

  it('rejects undefined inside an object and names the path', () => {
    expect(() => canonicalJson({ a: { b: undefined } })).toThrow(/\$\.a\.b/);
  });

  it('rejects values nested too deeply', () => {
    const deep = Array.from({ length: 40 }).reduce<unknown>((inner) => [inner], 1);

    expect(() => canonicalJson(deep)).toThrow(CanonicalJsonError);
  });
});
