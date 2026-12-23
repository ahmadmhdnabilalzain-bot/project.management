import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { plain } from '../src/segments.js';
import { withoutSourceLinks } from '../src/source-links.js';

/** What the hand-written scanner replaced: exact, and too slow on long hostile text. */
const WRAPPED = /\(\s*\[source[^\]]*\]\([^\s]*\)\s*\)/g;
const BARE = /\[source[^\]]*\]\([^\s]*\)/g;

const PIECES = ['(', ')', '[', ']', '[source', '](', ' ', '  ', '\n', 'x', 'https://a.ae/(2)', ''];

describe('source links taken out of a line', () => {
  it.each([true, false])('gives what the pattern gave (wrapped: %s)', (wrapped) => {
    const pattern = wrapped ? WRAPPED : BARE;
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...PIECES), { maxLength: 30 }), (pieces) => {
        const text = pieces.join('');
        expect(withoutSourceLinks(text, { wrapped })).toBe(text.replace(pattern, ' '));
      }),
      { numRuns: 5000 },
    );
  });

  it('keeps an address that holds brackets in one piece', () => {
    expect(plain('A rule. ([source](https://a.ae/No.%20(273)%20of.html)) More.')).toBe(
      'A rule. More.',
    );
  });

  it.each(['([source', '[source](', '([source]( ', '[source](x'])(
    'takes 50,000 repetitions of %s in well under a second',
    (unit) => {
      const text = unit.repeat(50_000);
      const started = performance.now();
      plain(text);
      expect(performance.now() - started).toBeLessThan(500);
    },
  );
});
