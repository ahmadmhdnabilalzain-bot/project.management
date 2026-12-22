import { describe, expect, it } from 'vitest';
import { scanForMoney } from './scan.js';

/** How a letter can be written: each entry is a code and the form its letters are in. */
const CODES = [
  { code: 'AED', form: 'plain' },
  { code: '\uff21\uff25\uff24', form: 'wide' },
  { code: '\u{1d400}\u{1d404}\u{1d403}', form: 'styled' },
  { code: '\u1d2c\u1d31\u1d30', form: 'raised' },
  { code: '\u062f\u0631\u0647\u0645', form: 'plain' },
] as const;

/** A letter glued to the code: a footnote mark, a sign, a full-width or mathematical letter. */
const GLUED = [
  { letter: '\u1d43', form: 'raised' },
  { letter: '\u00aa', form: 'raised' },
  { letter: '\u2122', form: 'raised' },
  { letter: '\uff41', form: 'wide' },
  { letter: '\uff21', form: 'wide' },
  { letter: '\u{1d41a}', form: 'styled' },
] as const;

const AMOUNTS = ['500', '\u2075\u2070\u2070', '\uff15\uff10\uff10'] as const;

// A letter in the same form as the code is just a longer word ("AEDa"), as it is in plain text.
const cases = CODES.flatMap(({ code, form }) =>
  GLUED.filter((glued) => glued.form !== form).flatMap(({ letter }) =>
    [`${code}${letter}`, `${letter}${code}`, `${letter}${code}${letter}`].flatMap((written) =>
      AMOUNTS.flatMap((amount) => [`${written} ${amount}`, `${amount} ${written}`]),
    ),
  ),
);

describe('a letter glued to a currency code', () => {
  it('never hides the amount, before the code, after it or both', () => {
    expect(cases.length).toBeGreaterThan(400);
    expect(cases.filter((text) => scanForMoney(text).clean)).toEqual([]);
  });

  it('reads a code whose letters are written in two forms', () => {
    // Full width "A", mathematical "E", plain "D": only the reading with both forms sees it.
    expect(scanForMoney('\uff21\u{1d404}D 500').clean).toBe(false);
  });

  it('reads a longer word in one form as a word, as in plain text', () => {
    expect(scanForMoney('AEDa 500')).toEqual({ clean: true });
  });
});
