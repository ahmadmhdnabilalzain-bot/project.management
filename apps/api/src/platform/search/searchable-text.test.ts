import { describe, expect, it } from 'vitest';
import { searchableText } from './searchable-text.js';

describe('the text a record is indexed by', () => {
  it('is the text itself while it is short enough', () => {
    expect(searchableText('podium membrane', 100)).toBe('podium membrane');
  });

  it('keeps the last word of a long history', () => {
    const text = `first ${'approved again '.repeat(20_000)}delaminated`;

    const kept = searchableText(text, 200);

    expect(kept.length).toBeLessThanOrEqual(200);
    expect(kept.startsWith('first approved')).toBe(true);
    expect(kept.split(' ')).toContain('delaminated');
  });
});

describe('a cut through a character of two halves', () => {
  it.each([10, 11, 12, 13])('leaves no half at a limit of %i', (limit) => {
    expect(searchableText('🏗'.repeat(40), limit).isWellFormed()).toBe(true);
  });
});
