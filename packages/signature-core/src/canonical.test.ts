import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalBytes, canonicalize } from './canonical.js';
import { SignatureCoreError } from './errors.js';

function doubleFromBits(hex: string): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt(`0x${hex}`));
  return view.getFloat64(0);
}

describe('canonicalize: RFC 8785', () => {
  it('matches_the_section_3_2_4_sample', () => {
    const input = JSON.parse(
      '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],' +
        '"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/",' +
        '"literals":[null,true,false]}',
    ) as unknown;
    expect(canonicalize(input)).toBe(
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
        '"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
    );
  });

  it('sorts_keys_by_utf16_code_units_as_in_section_3_2_3', () => {
    const keys = ['\u20ac', '\r', '\ufb33', '1', '\u{1f600}', '\u0080', '\u00f6'];
    const object = Object.fromEntries(keys.map((key) => [key, 'x']));
    const expectedOrder = ['\r', '1', '\u0080', '\u00f6', '\u20ac', '\u{1f600}', '\ufb33'];
    expect(canonicalize(object)).toBe(
      `{${expectedOrder.map((key) => `${JSON.stringify(key)}:"x"`).join(',')}}`,
    );
  });

  it.each([
    ['0000000000000000', '0'],
    ['8000000000000000', '0'],
    ['0000000000000001', '5e-324'],
    ['8000000000000001', '-5e-324'],
    ['7fefffffffffffff', '1.7976931348623157e+308'],
    ['ffefffffffffffff', '-1.7976931348623157e+308'],
    ['4340000000000000', '9007199254740992'],
    ['c340000000000000', '-9007199254740992'],
    ['4430000000000000', '295147905179352830000'],
    ['44b52d02c7e14af5', '9.999999999999997e+22'],
    ['44b52d02c7e14af6', '1e+23'],
    ['44b52d02c7e14af7', '1.0000000000000001e+23'],
    ['444b1ae4d6e2ef4e', '999999999999999700000'],
    ['444b1ae4d6e2ef4f', '999999999999999900000'],
    ['444b1ae4d6e2ef50', '1e+21'],
    ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
    ['3eb0c6f7a0b5ed8d', '0.000001'],
    ['41b3de4355555553', '333333333.3333332'],
    ['41b3de4355555554', '333333333.33333325'],
    ['41b3de4355555555', '333333333.3333333'],
    ['41b3de4355555556', '333333333.3333334'],
    ['41b3de4355555557', '333333333.33333343'],
    ['becbf647612f3696', '-0.0000033333333333333333'],
    ['43143ff3c1cb0959', '1424953923781206.2'],
  ])('serialises_the_appendix_b_number_%s_as_%s', (bits, expected) => {
    expect(canonicalize(doubleFromBits(bits))).toBe(expected);
  });

  it('keeps_arabic_text_as_utf8_and_sorts_arabic_keys', () => {
    const value = { ب: 'باء', أ: 'ألف', text: 'أُقِرّ بأنني راجعت هذا السجل' };
    const text = canonicalize(value);
    expect(text).toBe('{"text":"أُقِرّ بأنني راجعت هذا السجل","أ":"ألف","ب":"باء"}');
    expect(new TextDecoder().decode(canonicalBytes(value))).toBe(text);
  });

  it('escapes_control_characters_but_not_line_separators', () => {
    expect(canonicalize('\u0001\u2028\u007f')).toBe('"\\u0001\u2028\u007f"');
  });

  it('is_independent_of_insertion_order', () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalize({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });

  it('accepts_objects_without_a_prototype', () => {
    const bare = Object.create(null) as Record<string, number>;
    bare['a'] = 1;
    expect(canonicalize(bare)).toBe('{"a":1}');
  });
});

describe('canonicalize: refusals', () => {
  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
    ['a bigint', 10n],
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
    ['a Date', new Date(0)],
    ['a Map', new Map()],
    ['an undefined member', { a: undefined }],
    ['a lone high surrogate', '\ud800'],
    ['a lone low surrogate in a key', { '\udc00': 1 }],
  ])('throws_CANONICALIZATION_FAILED_for_%s', (_name, value) => {
    expect(() => canonicalize(value)).toThrow(SignatureCoreError);
    try {
      canonicalize(value);
    } catch (error) {
      expect((error as SignatureCoreError).code).toBe('CANONICALIZATION_FAILED');
    }
  });

  it('throws_for_nesting_beyond_the_limit_instead_of_overflowing_the_stack', () => {
    let deep: unknown = 1;
    for (let level = 0; level < 100; level += 1) deep = [deep];
    expect(() => canonicalize(deep)).toThrow(/nesting/);
  });
});

describe('canonicalize: properties', () => {
  it('is_idempotent_over_parse_for_any_json_value', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const once = canonicalize(value);
        expect(canonicalize(JSON.parse(once))).toBe(once);
      }),
    );
  });
});
