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

describe('a bracketed remark joins a figure and a currency only when it holds a number word', () => {
  it.each([
    'Room 101 (first aid) AED',
    'Level 2 (near lift) AED cabinet',
    'AED (lobby) 2 nos',
    'Install AED (ground floor) 1 no',
    'Door D-12 (fire rated) DH-05',
    'DH (door holder) 3',
    'BS 5266-1 (emergency lighting) AED',
    'Zone 5 (rooms A, B, C) QAR',
    'Door 5 (see note) INR',
    'Level 2 (someone tentative) AED cabinet',
    'غرفة 101 (الإسعافات الأولية) AED',
    'الطابق 2 (قرب المصعد) AED',
    'AED (الردهة) 2',
    'لوحة 5 (القسم الفني) AED',
    'بند 5 (بعد الفحص) QAR',
    'جدار 5 (عند الفتحة) INR',
    'AED (الفني) 3',
    'باب 5 (يوم الأحد) AED',
    'باب 5 (يوم الاثنين) AED',
    'باب 5 (يوم الأربعاء) AED',
    'طابق 3 (الدور العاشر) AED',
  ])('passes %s', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });

  // Figures in a bracket are not the amount written again: beside a currency they are caught
  // by the plain rules, and elsewhere they are a count or a reference.
  it.each(['Panel 5 (one of 2 sets) AED cabinet', 'AED (one of 2 sets) 5'])(
    'passes a bracket that holds figures: %s',
    (text) => {
      expect(scanForMoney(text)).toEqual({ clean: true });
    },
  );

  it.each([
    '5,000 (five thousand) dirhams',
    'AED (five thousand) 5,000',
    '5,000 (Five Thousand only) AED',
    'QAR (TWELVE) 12',
    '15 (fifteen) AED',
    '25 (twenty-five) AED',
    '90 (say ninety) SAR',
    'AED (one hundred and nineteen) 119',
    '1,000,000 (one million) AED',
    'AED (two billion) 2,000,000,000',
    '5 (five) AED cabinets',
    '5,000 (خمسة آلاف) درهم',
    'درهم (خمسة آلاف) 5,000',
    '5,000 (خمسة آلاف درهم فقط لا غير) AED',
    '12 (اثنا عشر) درهم',
    '250 (مائتان وخمسون) درهم',
    '1,500 (ألف وخمسمائة) درهم',
    'درهم (ألفان) 2,000',
    '100 (مئة) درهم',
    '40 (أربعين) ريال',
    '3,000,000 (ثلاثة ملايين) درهم',
    '8,000 (ثمانية آلاف) درهم',
    '2,000,000,000 (ملياران) درهم',
    '6 (وستة) دراهم 6 (ستة) درهم',
  ])('refuses the amount with its words: %s', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });
});
