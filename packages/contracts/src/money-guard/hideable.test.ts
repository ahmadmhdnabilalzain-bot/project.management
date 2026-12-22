import { describe, expect, it } from 'vitest';
import { HOSTILE_LIMIT_UNITS, costInReferenceUnits } from './cpu-cost.test-support.js';
import { hideable } from './hideable.js';

const MARK = '\\u0001';

describe('hideable', () => {
  it('allows the marker before every letter, class and literal stop after the first atom', () => {
    expect(hideable('A\\.?E')).toBe(`A${MARK}?\\.?${MARK}?E`);
    expect(hideable('h[ae](?:x)')).toBe(`h${MARK}?[ae](?:${MARK}?x)`);
  });

  it('keeps a class holding escapes whole', () => {
    expect(hideable('a[\\]\\[ ]b')).toBe(`a${MARK}?[\\]\\[ ]${MARK}?b`);
  });

  it('throws on an unclosed class instead of splitting it', () => {
    expect(() => hideable('a[bc')).toThrow(SyntaxError);
    expect(() => hideable('a[bc\\]')).toThrow(SyntaxError);
  });

  it.each([
    ['unclosed brackets', '['.repeat(100_000)],
    ['escaped brackets after an open one', `[${'\\['.repeat(100_000)}`],
  ])('stays linear on %s', (_label, source) => {
    expect(() => hideable(source)).toThrow(SyntaxError);
    const cost = costInReferenceUnits(() => {
      expect(() => hideable(source)).toThrow(SyntaxError);
    });
    expect(cost).toBeLessThan(HOSTILE_LIMIT_UNITS);
  });
});
