/**
 * What is found by its shape alone: contact details, identity numbers and amounts of money, in
 * English and Arabic and in every kind of digit. Text is matched decomposed (NFD).
 */

const DIGIT = '\\p{Nd}';
/** Ids of records are matched first and kept, so that no later rule can cut into one. */
export const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

/** A record is sent as JSON, where a line break is written as a backslash and a letter. */
const LINE_BREAK = '(?:[\\r\\n\\p{Zl}\\p{Zp}]|\\\\[rn])';
/**
 * A run of line breaks, taken whole so that it counts once and can be read in one way only. The
 * bound keeps the search linear.
 */
const LINE_BREAKS = `${LINE_BREAK}{1,50}(?!${LINE_BREAK})`;
/**
 * Any short run of what people put between the digits: spaces, dashes, brackets, dots, slashes,
 * bars, commas, middle dots and line breaks.
 */
const GAP = `(?:[\\p{Zs}\\p{Pd}\\p{Pc}\\p{Cf}\\t.()/|,\\u00b7\\u060c]|\\\\t|${LINE_BREAKS}){0,7}`;
const NEXT = `(?:${GAP}(?!${UUID})${DIGIT})`;
const digits = (count: number): string => `${NEXT}{${String(count)}}`;
/**
 * A phone number takes every digit that follows: cut off at a length, it would take the start of
 * the number beside it and leave the rest. Too much hidden is put back; too little is sent.
 */
const PHONE_REST = `${NEXT}{7,}`;
/**
 * Where a phone number may start: not inside a longer number, a date or a reference. A letter may
 * be joined to it, and a comma may part it from a figure before it.
 */
const YEAR = '(?:19|20|١٩|٢٠|۱۹|۲۰)\\p{Nd}{2}(?!\\p{Nd})';
const DAY_OR_MONTH = `${DIGIT}{1,2}`;
const PARTS = '[./\\-]';
/** A date written day first, such as 02/01/2027, is no phone number, from either of its starts. */
const NOT_IN_A_DATE =
  `(?!${DAY_OR_MONTH}${PARTS}${DAY_OR_MONTH}${PARTS}${YEAR})` +
  `(?!(?<=(?<!${DIGIT})${DAY_OR_MONTH}/)${DAY_OR_MONTH}/${YEAR})`;
const NUMBER_START = `(?<!\\p{N})(?<!\\p{N}[.\\-])${NOT_IN_A_DATE}`;

/** Arabic words carry hamza and vowel marks once decomposed: any may follow each letter. */
const arabic = (word: string): string =>
  Array.from(word.normalize('NFD').replace(/\p{M}/gu, ''))
    .map((letter) => `${letter === '.' ? '\\.' : letter}[\\p{M}\\u0640]*`)
    .join('');
const oneOf = (latin: readonly string[], words: readonly string[]): string =>
  `(?:${[...latin, ...words.map(arabic)].join('|')})`;

/** A whole figure, with the separators people write in it. */
const FIGURE = `${DIGIT}(?:[.,'\\u066b\\u066c\\u060c\\p{Zs}]?(?!${UUID})${DIGIT})*`;
const BIG = oneOf(
  ['millions?', 'billions?', 'mn', 'bn', 'lakhs?', 'lacs?', 'crores?'],
  ['مليون', 'ملايين', 'مليار'],
);
const SIZE = oneOf(['thousand', 'k', 'm'], ['الف', 'الاف']);
const ANY_SIZE = `(?:${BIG}|${SIZE})(?!\\p{Script=Latin})`;
const SYMBOL_CODES = [
  'AED',
  'USD',
  'SAR',
  'EUR',
  'GBP',
  'QAR',
  'OMR',
  'KWD',
  'BHD',
  'JOD',
  'EGP',
  'INR',
  'PKR',
  'CHF',
];
const SYMBOL = [...SYMBOL_CODES, 'US\\$', '\\$'];
const CURRENCY_WORDS = [
  'dirhams?',
  'dollars?',
  'riyals?',
  'euros?',
  'pounds?',
  'rupees?',
  'dinars?',
];
const ARABIC_CURRENCIES = [
  'درهم',
  'دراهم',
  'د.إ',
  'ريال',
  'ر.س',
  'دولار',
  'جنيه',
  'دينار',
  'دنانير',
  'روبية',
  'روبيه',
  'روبيات',
];
/**
 * `SR`, `S.R.`, `KD` and `Rs.` also begin references, so they hide the figure beside them only, not every long
 * figure of the text.
 */
const SIGNS = ['€', '£', '﷼', 'Dhs?\\.?', 'DH\\.', 'SR', 'S\\.R\\.?', 'KD', 'Rs\\.?'];
const CURRENCY = oneOf([...SYMBOL, ...SIGNS, ...CURRENCY_WORDS], ARABIC_CURRENCIES);
const SPACE = '[\\p{Zs}\\p{Pd}\\p{Cf}]{0,3}';

const AMOUNTS: readonly string[] = [
  // The currency first: "AED 4,500,000", "$12 million".
  `(?<!\\p{Script=Latin})${CURRENCY}${SPACE}${FIGURE}(?:${SPACE}${ANY_SIZE})?`,
  `${BIG}[\\p{M}]*(?:ي|ين|ان)?${SPACE}${CURRENCY}`,
];

/**
 * The figure first: "4,500,000 dirhams", "2.4 million". Searched as every run of figures, each read
 * once, and then whether money follows it. A pattern for both at once starts over at every digit,
 * and one that stops short leaves the first figures of a list in the clear.
 */
export const AMOUNT_AFTER_FIGURE = {
  figures: FIGURE,
  // A currency, or a size that only money or very large counts have.
  followedBy: `${SPACE}(?:(?:${ANY_SIZE}${SPACE})?${CURRENCY}|${BIG})(?!\\p{Script=Latin})`,
};

const PASSPORT_LABEL =
  `(?:passport|${arabic('جواز')}(?:\\p{L}\\p{M}*){0,2}(?: ${arabic('السفر')})?)` +
  `(?:[ \\p{Pd}\\p{Cf}]{0,3}(?:no\\.?|num\\.?|number|#|${arabic('رقم')}))?` +
  `(?:[\\s\\p{Cf}]{0,3}(?:is|${arabic('هو')}))?[ :#=\\p{Pd}\\p{Cf}]{0,4}`;

/**
 * A text that names a currency anywhere is about money: every long figure in it is hidden,
 * whatever stands between the two. Chasing the forms people write never ends.
 */
export const NAMES_CURRENCY = oneOf(
  [
    `(?<!\\p{Script=Latin})(?:${[...SYMBOL_CODES, ...CURRENCY_WORDS, 'Dhs?'].join('|')})s?(?!\\p{Script=Latin})`,
    ...['€', '£', '﷼', '\\$'],
  ],
  ARABIC_CURRENCIES,
);
/** With a thousands separator a figure has four digits or more, so the digits are what count. */
export const LONG_FIGURE_DIGITS = 4;

const LOCAL = '[\\p{L}\\p{M}\\p{N}._%+\\-]';
const AT_DOMAIN = '@[\\p{L}\\p{M}\\p{N}.\\-]+\\.\\p{L}{2,}';
/**
 * Starts only where a run of address characters starts: tried from every character of a long run,
 * the time grows with the square of its length. Addresses written on are taken with the first.
 */
const EMAIL = `(?<!${LOCAL})${LOCAL}+${AT_DOMAIN}(?:${LOCAL}*${AT_DOMAIN})*`;

/** Each is searched for on its own (see `find-personal-data.ts`), so their order decides nothing. */
export const SHAPES: readonly (readonly [kind: string, pattern: string])[] = [
  ['email', EMAIL],
  ['iban', `AE${GAP}${DIGIT}{2}${digits(19)}`],
  ['phone', `(?:\\+|(?<!${DIGIT})00)${PHONE_REST}`],
  ['emirates-id', `(?:784|٧٨٤|۷۸۴)${digits(12)}`],
  ['phone', `${NUMBER_START}(?:[0٠۰]|971|٩٧١|۹۷۱)${PHONE_REST}`],
  // A mobile written without its leading zero: nine digits or more from a mobile prefix.
  ['phone', `${NUMBER_START}[5٥۵]${GAP}[024568٠٢٤٥٦٨۰۲۴۵۶۸]${PHONE_REST}`],
  // A whole local number after "1." or "4-", where looser digits would be a date or a reference.
  [
    'phone',
    `(?<=${DIGIT}[.\\-])(?:(?:[0٠۰]|971|٩٧١|۹۷۱)[ \\-]?${DIGIT}{1,2}[ \\-]?(?:${DIGIT}{7}|${DIGIT}{3}[ \\-]?${DIGIT}{4})|[5٥۵]${DIGIT}{8})(?!${DIGIT})`,
  ],
  // The number is looked for first: the label behind it is read only where one starts, not at
  // every character of the text.
  ['passport', `(?=[A-Z]{0,2} ?${DIGIT})(?<=${PASSPORT_LABEL})(?:[A-Z]{1,2} ?)?${DIGIT}{6,9}`],
  ...AMOUNTS.map((pattern) => ['amount', pattern] as const),
];
