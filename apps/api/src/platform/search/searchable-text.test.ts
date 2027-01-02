import { describe, expect, it } from 'vitest';
import { textParts } from './searchable-text.js';

describe('the parts of a long text', () => {
  it('is one part when the text fits', () => {
    expect(textParts('fire door', 20, 3)).toEqual(['fire door']);
    expect(textParts('', 20, 3)).toEqual(['']);
  });

  it('cuts between words and keeps every word in order', () => {
    expect(textParts('fire door red door lamp', 10, 5)).toEqual(['fire door', 'red door', 'lamp']);
  });

  it('repeats the last words of a part, so a phrase at the cut stands in one', () => {
    const parts = textParts('aa bb cc dd ee ff gg hh', 12, 5);

    expect(parts).toEqual(['aa bb cc dd', 'dd ee ff gg', 'gg hh']);
  });

  it('cuts a word longer than a part', () => {
    expect(textParts('abcdefgh', 3, 5)).toEqual(['abc', 'def', 'gh']);
  });

  it('keeps the first and the newest of a text past the bound', () => {
    expect(textParts('one two six ten red', 3, 3)).toEqual(['one', 'ten', 'red']);
  });

  it('keeps only the first under a bound of one', () => {
    expect(textParts('one two six', 3, 1)).toEqual(['one']);
  });

  it('leaves no half of a character', () => {
    expect(textParts('ab😀cd', 3, 5).every((part) => part.isWellFormed())).toBe(true);
  });
});
