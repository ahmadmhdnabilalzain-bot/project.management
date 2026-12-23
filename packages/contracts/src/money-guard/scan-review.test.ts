import { describe, expect, it } from 'vitest';
import { MONEY_GUARD_MAX_LENGTH, scanForMoney } from './scan.js';

describe('amounts written in ordinary ways', () => {
  it.each([
    'AED. 500',
    'A.E.D. 500',
    'Aed. 500/-',
    'Dirhams. 500',
    '500 UAE Dirhams',
    '1.2 million UAE dirhams',
    '500 U.A.E. dirhams',
    '500 Emirati dirhams',
    '500 UAE\u200bdirhams',
    '500 ال\u200bدرهم',
    '500 ب\u200bال\u200bدرهم',
    '500 in AED',
    '500 i\u200bn AED',
    'AED, 500',
    'AED | 500',
    '| 500 | AED |',
    '`AED` 500',
    '500 `AED`',
    'AED `500`',
    'AED \u2075\u2070\u2070',
    'AED \u{1d7d3}\u{1d7ce}\u{1d7ce}',
    '\u{1d400}\u{1d404}\u{1d403} 500',
    'AED \uff15\uff10\uff10',
    '500 \ufdfc',
    '500 \ufea9\ufead\ufeeb\ufee2',
  ])('refuses %j', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });
});

describe('folding compatibility characters never hides a code', () => {
  it.each([
    '500 AED\u1d43',
    '\u00aaAED 500',
    'x\u2122AED 500',
    // Invisible fillers that are also letters: they must stay invisible, never become a space.
    '500 AE\u3164D\u1d43',
    '500 AE\uffa0D\u1d43',
    'A\u3164ED\u1d43 500',
    'A\uffa0ED\u1d43 500',
    '500 AED\u2460',
    '\u2075\u2070\u2070 AED\u2122',
    'AED\u1d43 \u2075\u2070\u2070',
    '\u00aaAED \u2075\u2070\u2070',
  ])('still refuses %j', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });
});

describe('a line break never joins a number and a currency', () => {
  it.each([
    'Level 2\nAED cabinet',
    'Level 2\r\nAED cabinet',
    'Level 2\u2028AED cabinet',
    'Level 2 \n AED cabinet',
    'Cost in AED\n500 units delivered',
    'Level 2\n\nDh rates later',
  ])('passes %j', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });

  it.each(['Allow this:\nAED 500', 'Total\n500 AED\nthanks'])(
    'still refuses an amount on its own line: %j',
    (text) => {
      expect(scanForMoney(text).clean).toBe(false);
    },
  );
});

describe('a text above the maximum length', () => {
  it('is refused without being scanned, never passed', () => {
    const text = 'a'.repeat(MONEY_GUARD_MAX_LENGTH + 1);
    expect(scanForMoney(text)).toEqual({
      clean: false,
      match: { ruleId: 'MG-LENGTH', start: 0, end: text.length },
    });
    expect(scanForMoney('a'.repeat(MONEY_GUARD_MAX_LENGTH))).toEqual({ clean: true });
  });
});

describe('near misses beside nationality words and bracketed text', () => {
  it.each([
    'US 500 series',
    '500 American oak doors',
    'Saudi 500 mm pipe',
    'Indian 500 grade granite',
    'UAE 5 year warranty',
    'BUS 500 duct',
    '500 (five hundred) doors',
    '500 (east wing) sockets',
    '5,000 (five thousand) kg',
    'AED (station) by gate',
    'عدد 500 سعودي',
  ])('passes %s', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });
});
