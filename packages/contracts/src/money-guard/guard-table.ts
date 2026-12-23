/**
 * The money-guard table (docs/api/conventions.md section 7.8, docs/design/blocker-register.md
 * section 2.4, leader ruling R7). It is DATA: the engine in `scan.ts` is generic, and every
 * row below names one currency token with the examples that prove it.
 *
 * A row is a currency token only. The guard fires when a token sits next to a number, so
 * "AED" alone, a bare number and a unit ("50k lux") all pass. A row without a positive
 * example, or a positive that no longer matches, fails `guard-table.test.ts`; removing a
 * row fails the mutation check in `guard-mutation.test.ts`.
 *
 * Patterns are regex SOURCES matched against NORMALISED text (see `normalize.ts`): Arabic-Indic
 * and fullwidth digits are already ASCII, Arabic diacritics, tatweel and bidi controls are
 * gone, and every alef variant is a bare alef. So a pattern never lists those variants.
 */

/** How a token is kept apart from the letters around it. */
export type TokenScript =
  /** An alphabetic Latin token: must not be glued to other Latin letters ("Dhabi", "USDA"). */
  | 'latin'
  /** An Arabic word: may carry the Arabic prefixes (wa, fa, bi, ka, li, al) but no other letter. */
  | 'arabic'
  /** A symbol ($, €): no letter boundary applies. */
  | 'symbol';

export interface GuardRow {
  /** Stable id, never reused: tests, logs and the `ruleId` of a match name it. */
  readonly id: string;
  readonly description: string;
  readonly script: TokenScript;
  /** Regex source of the token, matched on normalised text. */
  readonly token: string;
  /** False for ISO codes that collide with ordinary upper-case words when lower-cased. */
  readonly caseInsensitive: boolean;
  /**
   * False when a dash glued to the token is usually part of a code, not a minus sign ("DH-12").
   * The token then needs a space or colon before a sign. Defaults to true.
   */
  readonly bareDashMatches?: boolean;
  /**
   * Regex source of the number, for a token that is also an ordinary word beside small counts
   * ("2 AEDs"). Defaults to any number.
   */
  readonly amount?: string;
  /** Texts that MUST be refused: each contains the token next to a number. */
  readonly positives: readonly string[];
  /** Texts that MUST pass: the token without a number, glued to a longer word, or beside a unit. */
  readonly negatives: readonly string[];
}

const row = (
  id: string,
  description: string,
  script: TokenScript,
  token: string,
  caseInsensitive: boolean,
  positives: readonly string[],
  negatives: readonly string[],
  bareDashMatches?: boolean,
): GuardRow => ({
  id,
  description,
  script,
  token,
  caseInsensitive,
  positives,
  negatives,
  ...(bareDashMatches === undefined ? {} : { bareDashMatches }),
});

/** An ISO-style three-letter code row. */
const isoCode = (
  id: string,
  code: string,
  caseInsensitive: boolean,
  positives: readonly string[],
  negatives: readonly string[],
): GuardRow =>
  row(id, `${code} currency code`, 'latin', code, caseInsensitive, positives, negatives);

/**
 * The nationality that may stand before a currency word: "500 US dollars", "500 Saudi riyals".
 * A closed list, so that "500 American oak doors" stays a quantity.
 */
const LATIN_NATIONALITY =
  '(?:(?:U\\.?S\\.?|U\\.?A\\.?E\\.?|American|Emirati|Saudi|Qatari|Kuwaiti|Omani|Bahraini|Indian|Egyptian|Jordanian)[ \\u0001])?';
/** The same in Arabic, normalised (bare alefs): "500 سعودي ريال". */
const ARABIC_NATIONALITY =
  '(?:(?:امريكي|اماراتي|سعودي|قطري|كويتي|عماني|بحريني|هندي|مصري|اردني)[ \\u0001])?';

export const GUARD_TABLE: readonly GuardRow[] = [
  // --- Latin currency codes -------------------------------------------------------------
  row(
    'MG-001',
    'AED, also written A.E.D',
    'latin',
    'A\\.?E\\.?D\\.?',
    true,
    [
      'AED 500',
      'aed500',
      'Allow AED 450/m2',
      '1,200 AED',
      'A.E.D 75',
      'AED: 1.5',
      'AED-500',
      'AED - 500',
      'AED – 500',
      'AED—500',
      'AED ~500',
      'AED ≈ 500',
      'AED >500',
      'AED #500',
      '(AED) 500',
      '500/- AED',
      'AED (five thousand) 5,000',
      '5,000 (five thousand only) AED',
      'AED (خمسة الاف) 5,000',
    ],
    ['amounts are in AED', 'AEDs are tracked elsewhere', 'PAED 5', 'AED-DOC-0012', 'AED-A5'],
  ),
  isoCode('MG-002', 'USD', true, ['USD 2000', '2000 usd', 'USD2,000'], ['USDA 5', 'the USD rate']),
  isoCode('MG-003', 'EUR', true, ['EUR 90', '90 EUR'], ['EUROPE 5', 'EUR only']),
  isoCode('MG-004', 'GBP', true, ['GBP 12', '12 GBP'], ['GBPS 12', 'GBP only']),
  isoCode('MG-005', 'SAR', false, ['SAR 300', '300 SAR'], ['SAR team 5', 'sar 5', 'SARA 5']),
  isoCode('MG-006', 'QAR', false, ['QAR 300', '300 QAR'], ['qar 5', 'QARI 5']),
  isoCode('MG-007', 'KWD', false, ['KWD 30', '30 KWD'], ['kwd 5', 'KWDX 5']),
  isoCode('MG-008', 'BHD', false, ['BHD 30', '30 BHD'], ['bhd 5', 'BHDX 5']),
  isoCode('MG-009', 'OMR', false, ['OMR 30', '30 OMR'], ['omr 5', 'OMRX 5']),
  isoCode('MG-010', 'INR', false, ['INR 4500', '4500 INR'], ['inr 5', 'INRX 5']),
  isoCode('MG-011', 'PKR', false, ['PKR 4500', '4500 PKR'], ['pkr 5', 'PKRX 5']),
  isoCode('MG-012', 'EGP', false, ['EGP 900', '900 EGP'], ['egp 5', 'EGPX 5']),

  // --- Latin abbreviations and words ----------------------------------------------------
  row(
    'MG-013',
    'Dhs, with an optional full stop',
    'latin',
    'Dhs\\.?',
    true,
    ['Dhs 5', 'Dhs. 5,000', '5 Dhs', '5000 Dhs.', 'Dhs-500'],
    ['Dhs only', 'Dhsx 5'],
  ),
  row(
    'MG-014',
    'Dh, with an optional full stop',
    'latin',
    'Dh\\.?',
    true,
    ['Dh 5', '5 Dh', 'Dh. 50', 'Dh50'],
    ['Abu Dhabi 2030', 'Dhuhr prayer 5', 'Dh', 'DH-12', 'Madh 5'],
    false,
  ),
  row(
    'MG-015',
    'dirham, dirhams, dirhem, also after a nationality ("UAE dirhams")',
    'latin',
    `${LATIN_NATIONALITY}dirh[ae]ms?\\.?`,
    true,
    [
      '5000 dirhams',
      '3 million dirhams',
      'one fee of 1 dirham 5',
      'dirham 50',
      '450 Dirhems',
      '5,000 (five thousand) dirhams',
      '5,000 (five thousand) UAE dirhams',
      '500 (twenty-five thousand, five hundred) dirhams',
    ],
    ['the dirham is the unit', 'dirhamsx 5'],
  ),
  row(
    'MG-016',
    'dollar, dollars',
    'latin',
    `${LATIN_NATIONALITY}dollars?`,
    true,
    [
      '50 dollars',
      'dollar 5',
      '2 million dollars',
      '500 US dollars',
      '500 U.S. dollars',
      '500 American dollars',
      '2 million US dollars',
      'US dollars 500',
    ],
    ['dollar value only', 'dollarsx 5'],
  ),
  row(
    'MG-017',
    'euro, euros',
    'latin',
    'euros?',
    true,
    ['50 euros', 'euro 5'],
    ['the euro only', 'europe 5', 'Euroclad 5'],
  ),
  row(
    'MG-018',
    'fils, the dirham subunit',
    'latin',
    'fils',
    true,
    ['50 fils', 'fils 50'],
    ['filsx 5', 'fils only'],
  ),
  row(
    'MG-019',
    'dinar, dinars',
    'latin',
    `${LATIN_NATIONALITY}dinars?`,
    true,
    ['30 dinars', 'dinar 30', '500 Kuwaiti dinars', '500 Jordanian dinars', '500 Bahraini dinars'],
    ['dinar only', 'dinarx 5'],
  ),
  row(
    'MG-020',
    'riyal, rial and their plurals',
    'latin',
    `${LATIN_NATIONALITY}ri(?:y)?als?`,
    true,
    [
      '300 riyals',
      'rial 300',
      '300 rials',
      'riyal 3',
      '500 Saudi riyals',
      '500 Qatari riyals',
      '500 Omani rials',
    ],
    ['riyal only', 'rialtox 5', 'trials 5'],
  ),
  row(
    'MG-021',
    'rupee, rupees',
    'latin',
    `${LATIN_NATIONALITY}rupees?`,
    true,
    ['4500 rupees', 'rupee 5', '500 Indian rupees'],
    ['rupee only', 'rupeex 5'],
  ),

  {
    ...row(
      'MG-038',
      'AEDs, beside a number of three digits or more: a smaller one counts defibrillators',
      'latin',
      'A\\.?E\\.?D\\.?s\\.?',
      true,
      ['AEDs 500', 'AEDs: 1,200', '500 AEDs', '1 000 AEDs', 'AEDs 2.50'],
      ['2 AEDs at gate 3', 'AEDs: 2', 'AEDs are tracked elsewhere'],
    ),
    amount: '(?:\\d+(?:[.,]\\d+)+|\\d{3,})',
  },

  // --- Symbols --------------------------------------------------------------------------
  row(
    'MG-022',
    'dollar sign',
    'symbol',
    '\\$',
    false,
    ['$5', '$ 1,200', '1,200$', 'US$50', '＄500'],
    ['the $ sign', 'cost in $'],
  ),
  row('MG-023', 'euro sign', 'symbol', '€', false, ['€5', '€ 900', '900€'], ['the € sign']),
  row('MG-024', 'pound sign', 'symbol', '£', false, ['£5', '£ 12', '12£'], ['the £ sign']),
  row('MG-025', 'rupee sign', 'symbol', '₹', false, ['₹500', '500₹'], ['the ₹ sign']),
  row('MG-026', 'rial sign', 'symbol', '﷼', false, ['﷼500', '500﷼'], ['the ﷼ sign']),

  row(
    'MG-036',
    'UAE dirham sign (U+20C3, Unicode 18)',
    'symbol',
    '\\u20c3',
    false,
    ['\u20c3500', '\u20c3 1,200', '500\u20c3'],
    ['the \u20c3 sign'],
  ),
  row(
    'MG-037',
    'Saudi riyal sign (U+20C1, Unicode 17)',
    'symbol',
    '\\u20c1',
    false,
    ['\u20c1500', '500 \u20c1'],
    ['the \u20c1 sign'],
  ),

  // --- Arabic ---------------------------------------------------------------------------
  row(
    'MG-027',
    'the dirham sign (dal, full stop, alef)',
    'arabic',
    'د\\s?\\.\\s?ا\\.?',
    true,
    ['د.إ 500', '500 د.إ', 'د. إ 500', '٥٠٠ د.إ', 'د.ا 5'],
    ['د.إ', 'الدكتور د. احمد'],
  ),
  row(
    'MG-028',
    'dirham, dirhams (Arabic words)',
    'arabic',
    `${ARABIC_NATIONALITY}در(?:هم|اهم)(?:ا|ين|ان)?`,
    true,
    ['500 درهم', 'درهم 500', '٥٠٠ درهم', '5 دراهم', 'بالدرهم 5', '5 درهما', '٣ ملايين درهم 5'],
    ['الدرهم عملة', 'مدرهم 5', 'درهمي 5'],
  ),
  row(
    'MG-029',
    'dollar (Arabic)',
    'arabic',
    `${ARABIC_NATIONALITY}دولار(?:ا|ات|ين)?`,
    true,
    ['50 دولار', 'دولار 50', '5 دولارات'],
    ['سعر الدولار', 'دولاري 5'],
  ),
  row('MG-030', 'euro (Arabic)', 'arabic', 'يورو', true, ['50 يورو', 'يورو 50'], ['سعر اليورو']),
  row(
    'MG-031',
    'riyal (Arabic)',
    'arabic',
    `${ARABIC_NATIONALITY}ريال(?:ا|ات|ين)?`,
    true,
    [
      '300 ريال',
      'ريال 300',
      '3 ريالات',
      '500 ريالا',
      '500 ريالاً',
      '500 سعودي ريال',
      '500 ريال سعودي',
    ],
    ['ريال فقط'],
  ),
  row(
    'MG-032',
    'dinar (Arabic)',
    'arabic',
    `${ARABIC_NATIONALITY}(?:دينار(?:ا|ين)?|دنانير)`,
    true,
    ['30 دينار', 'دينار 30', '5 دنانير', '500 دينارا', '500 ديناراً', '500 كويتي دينار'],
    ['دينار فقط'],
  ),
  row(
    'MG-033',
    'pound (Arabic, the Egyptian and sterling name)',
    'arabic',
    'جنيه(?:ا|ات|ين)?',
    true,
    ['900 جنيه', 'جنيه 900', '3 جنيهات'],
    ['جنيه فقط'],
  ),
  row(
    'MG-034',
    'fils (Arabic)',
    'arabic',
    '(?:فلس|فلوس)ا?',
    true,
    ['50 فلس', 'فلس 50', '50 فلوس', '500 فلساً'],
    ['فلس فقط'],
  ),
  row(
    'MG-035',
    'rupee (Arabic)',
    'arabic',
    `${ARABIC_NATIONALITY}روبي(?:ه|ات)`,
    true,
    ['500 روبيه', 'روبيه 500', '5 روبيات'],
    ['روبيه فقط'],
  ),
];
