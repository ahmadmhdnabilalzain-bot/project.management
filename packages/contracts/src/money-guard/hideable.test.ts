import { describe, expect, it } from 'vitest';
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

  it('stays linear on a source of unclosed brackets', () => {
    const started = performance.now();
    hideable('['.repeat(100_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
