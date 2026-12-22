import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GUARD_TABLE } from './guard-table.js';
import { INVISIBLE_MARK, normaliseForMoneyScan } from './normalize.js';
import { isMoneyFree, scanForMoney } from './scan.js';

const refused = (text: string): boolean => !scanForMoney(text).clean;

describe('what the designs say must be refused (blocker design 2.4)', () => {
  it.each([
    'AED 50k',
    '50k AED',
    'Dhs. 5,000',
    '5000 dirhams',
    '3 million dirhams',
    'د.إ ٥٠٠',
    'Allow AED 450/m2',
    '$1,200 allowance',
    '1,200 AED',
    '450 dirhams',
    'Dh 5',
    '5 Dhs',
    '$5',
  ])('refuses %s', (text) => {
    expect(refused(text)).toBe(true);
  });
});

describe('false positives the designs list must pass', () => {
  it.each([
    ['a date', 'Inspection on 07/12/2026 at 09:30'],
    ['an ISO date', 'Raised 2026-12-07'],
    ['a quantity with a unit', '500 m3 of concrete, 25 mm bars'],
    ['a magnitude with a unit', '50k lux'],
    ['a bare magnitude', '12K'],
    ['a magnitude with a unit word', '3 million litres'],
    ['a clause number', 'See clause 5.000.2'],
    ['a drawing number', 'Drawing 4000-12 rev C'],
    ['a level', 'Level 10 slab'],
    ['a level with a unit', 'Level 10, 3.5 m above datum'],
    ['a place name with Dh', 'Abu Dhabi 2030 vision'],
    ['a word with Dh', 'Dhuhr prayer 5 minutes'],
    ['a drawing code with Dh', 'DH-12 rev 3'],
    ['a currency token without a number', 'All amounts are in AED and Dhs.'],
    ['a currency symbol without a number', 'the $ sign'],
    ['a room', 'Room 12, Tower 2, Block A3'],
    ['a phone-like number', 'Call extension 4412'],
    ['a percentage', 'Progress 45% against 40% planned'],
    ['a pound weight', 'Test load 500 pounds'],
    ['an agency name', 'USDA 5 approved'],
    ['a word starting with EUR', 'EUROPE 5'],
    ['empty text', ''],
    ['whitespace', '   \n\t'],
  ])('passes %s', (_label, text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });
});

describe('Arabic and mixed-direction text', () => {
  it.each([
    ['Arabic digits and the word', 'التكلفة ٥٠٠ درهم'],
    ['Extended Arabic-Indic digits', 'التكلفة ۵۰۰ درهم'],
    ['the dirham sign with Arabic digits', 'السعر د.إ ١٢٠٠'],
    ['Arabic thousands separator', 'المبلغ ١٬٢٠٠ درهم'],
    ['Arabic decimal separator', 'المبلغ ٥٫٥ درهم'],
    ['with the article prefix', 'تم الدفع بالدرهم 500'],
    ['with diacritics', 'التكلفة ٥٠٠ دِرْهَم'],
    ['with tatweel', 'التكلفة ٥٠٠ درهـــم'],
    ['an Arabic magnitude', 'المبلغ ٥ آلاف درهم'],
    ['an English code inside Arabic text', 'تم الاتفاق على AED 450 للمتر'],
    ['an English code glued to an Arabic prefix', 'بAED 450'],
    ['Arabic text around a Latin amount', 'السعر 500 AED شامل'],
    ['a right-to-left mark between token and number', 'AED‏ 500'],
    ['a left-to-right isolate around the number', 'AED ⁦500⁩'],
    ['a zero-width space inside the token', 'A​ED 500'],
    ['fullwidth digits', 'AED ５００'],
    ['a fullwidth dollar sign', '＄500'],
    ['a no-break space', 'AED 500'],
  ])('refuses %s', (_label, text) => {
    expect(refused(text)).toBe(true);
  });

  it.each([
    ['Arabic text with a drawing number', 'راجع المخطط رقم 4000-12 للمستوى 10'],
    ['Arabic text with a quantity', 'صب ٥٠٠ متر مكعب من الخرسانة'],
    ['the word without a number', 'جميع المبالغ بالدرهم'],
    ['Arabic text with a Latin level', 'الطابق Level 10'],
    ['a longer Arabic word that ends in the token letters', 'مدرهم 5'],
  ])('passes %s', (_label, text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });
});

describe('dashes, marks and brackets between a token and its number', () => {
  it.each([
    'AED-500',
    'AED - 500',
    'AED \u2013 500',
    'AED\u2014500',
    'AED \u2212500',
    'AED ~500',
    'AED \u2248 500',
    'AED <500',
    'AED >500',
    'AED #500',
    '(AED) 500',
    '500/- AED',
    '500/-AED',
    '$-5',
    'USD\u2013250',
    'Dh -5',
    'Dhs - 5',
  ])('refuses %s', (text) => {
    expect(refused(text)).toBe(true);
  });

  it.each(['AED-DOC-0012', 'AED-A5', 'DH-12', 'AED / DOC', 'AED (see note)'])(
    'passes %s',
    (text) => {
      expect(scanForMoney(text)).toEqual({ clean: true });
    },
  );
});

describe('where the match is reported', () => {
  it('reports the rule and a range into the original text', () => {
    const text = 'Allow AED 450/m2 for the slab';
    const result = scanForMoney(text);
    expect(result.clean).toBe(false);
    if (!result.clean) {
      expect(result.match.ruleId).toBe('MG-001');
      expect(text.slice(result.match.start, result.match.end)).toBe('AED 450');
    }
  });

  it('reports a number-then-token match from the number', () => {
    const text = 'fee 1,200 AED agreed';
    const result = scanForMoney(text);
    expect(result.clean).toBe(false);
    if (!result.clean) {
      expect(text.slice(result.match.start, result.match.end)).toBe('1,200 AED');
    }
  });

  it('reports the range in original coordinates when characters were normalised away', () => {
    const text = 'AED‏ ٥٠٠';
    const result = scanForMoney(text);
    expect(result.clean).toBe(false);
    if (!result.clean) {
      expect(result.match.start).toBe(0);
      expect(result.match.end).toBe(text.length);
    }
  });

  it('reports the earliest match when two rows hit', () => {
    const text = 'first $5 then 7 AED';
    const result = scanForMoney(text);
    expect(result.clean).toBe(false);
    if (!result.clean) {
      expect(result.match.ruleId).toBe('MG-022');
      expect(result.match.start).toBe(text.indexOf('$5'));
    }
  });
});

describe('normalisation', () => {
  it('maps Arabic-Indic, extended and fullwidth digits to ASCII and keeps an index map', () => {
    const normalised = normaliseForMoneyScan('٠١٢ ۳۴ ５６');
    expect(normalised.text).toBe('012 34 56');
    expect(normalised.starts).toHaveLength(normalised.text.length);
    expect(normalised.ends).toHaveLength(normalised.text.length);
  });

  it('drops diacritics, tatweel and invisible characters that separate nothing', () => {
    expect(
      normaliseForMoneyScan('\u200f\u062f\u0650\u0631\u0647\u0640\u0645\u200e 5\u200b0').text,
    ).toBe('\u062f\u0631\u0647\u0645 50');
  });

  it('keeps one marker where invisible characters sit between two letters', () => {
    expect(normaliseForMoneyScan('fee\u200b\u200b\u00adAED').text).toBe(`fee${INVISIBLE_MARK}AED`);
  });

  it('makes every alef variant a bare alef', () => {
    expect(normaliseForMoneyScan('أإآٱ').text).toBe('اااا');
  });
});

describe('properties', () => {
  const digits = fc.integer({ min: 1, max: 99_999_999 }).map(String);
  const latinTokens = ['AED', 'USD', 'EUR', 'GBP', 'Dhs', 'Dh', 'dirhams', '$', '€', '£'];

  it('refuses any currency token placed next to any generated number', () => {
    fc.assert(
      fc.property(
        digits,
        fc.constantFrom(...latinTokens),
        fc.boolean(),
        fc.constantFrom('', ' ', '  '),
        (number, token, before, space) => {
          const text = before ? `${token}${space}${number}` : `${number}${space}${token}`;
          return refused(text);
        },
      ),
    );
  });

  it('passes the same number beside any unit', () => {
    const units = ['m', 'm2', 'm3', 'mm', 'kg', 'tons', 'lux', 'litres', 'bars', 'nos', '%'];
    fc.assert(
      fc.property(
        digits,
        fc.constantFrom(...units),
        fc.constantFrom('', ' '),
        (number, unit, space) =>
          isMoneyFree(`${number}${space}${unit}`) && isMoneyFree(`${unit}${space}${number}`),
      ),
    );
  });

  it('never throws and never reports a range outside the text, for any string', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (text) => {
        const result = scanForMoney(text);
        return (
          result.clean ||
          (result.match.start >= 0 &&
            result.match.start < result.match.end &&
            result.match.end <= text.length)
        );
      }),
    );
  });

  it('finishes a hostile 100 000 character input quickly', () => {
    const hostile = `${'1 '.repeat(20_000)}${'A'.repeat(20_000)} ${'ا'.repeat(20_000)}`;
    const started = performance.now();
    scanForMoney(hostile);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it.each([
    ['a long chain of digit groups', '1,'.repeat(50_000)],
    ['one very long number', '1'.repeat(100_000)],
    ['many spaced digits and brackets', '1 )'.repeat(30_000)],
  ])('stays linear on %s', (_label, hostile) => {
    const started = performance.now();
    scanForMoney(hostile);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('keeps every table row id reachable from the shipped scanner', () => {
    for (const row of GUARD_TABLE) {
      const first = row.positives[0];
      expect(first).toBeDefined();
      expect(refused(first ?? '')).toBe(true);
    }
  });
});
