/**
 * What is found by its shape alone: contact details, identity numbers and amounts of money, in
 * English and Arabic and in every kind of digit. Text is matched decomposed (NFD).
 */

const DIGIT = '\\p{Nd}';
/** Ids of records are matched first and kept, so that no later rule can cut into one. */
export const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

/** Any short run of what people put between the digits: spaces, dashes, brackets, dots, slashes. */
const GAP = '[\\p{Zs}\\p{Pd}\\p{Pc}\\p{Cf}\\t.()/]{0,7}';
const NEXT = `(?:${GAP}(?!${UUID})${DIGIT})`;
const digits = (count: number): string => `${NEXT}{${String(count)}}`;
/**
 * A phone number takes every digit that follows: cut off at a length, it would take the start of
 * the number beside it and leave the rest. Too much hidden is put back; too little is sent.
 */
const PHONE_REST = `${NEXT}{7,}`;
/** Not the middle of a longer number or of a reference. A letter may be joined to it. */
const NUMBER_START = '(?<!\\p{N})(?<!\\p{N}[.,\\-])';

/** Arabic words carry hamza and vowel marks once decomposed: any may follow each letter. */
const arabic = (word: string): string =>
  Array.from(word.normalize('NFD').replace(/\p{M}/gu, ''))
    .map((letter) => `${letter === '.' ? '\\.' : letter}[\\p{M}\\u0640]*`)
    .join('');
const oneOf = (latin: readonly string[], words: readonly string[]): string =>
  `(?:${[...latin, ...words.map(arabic)].join('|')})`;

/** A whole figure, with the separators people write in it. */
const FIGURE = `${DIGIT}(?:[.,'\\u066b\\u066c\\u060c\\p{Zs}]?(?!${UUID})${DIGIT})*`;
const BIG = oneOf(['millions?', 'billions?', 'mn', 'bn'], ['مليون', 'ملايين', 'مليار']);
const SIZE = oneOf(['thousand', 'k', 'm'], ['الف', 'الاف']);
const ANY_SIZE = `(?:${BIG}|${SIZE})(?!\\p{Script=Latin})`;
const SYMBOL = ['AED', 'USD', 'SAR', 'EUR', 'GBP', 'QAR', 'OMR', 'KWD', 'BHD', 'US\\$', '\\$'];
const SIGNS = ['€', '£', '﷼', 'Dhs?\\.?', 'DH\\.'];
const CURRENCY = oneOf(
  [...SYMBOL, ...SIGNS, 'dirhams?', 'dollars?', 'riyals?', 'euros?', 'pounds?'],
  ['درهم', 'دراهم', 'د.إ', 'ريال', 'دولار'],
);
const SPACE = '[\\p{Zs}\\p{Pd}\\p{Cf}]{0,3}';

const AMOUNTS: readonly string[] = [
  // The currency first: "AED 4,500,000", "$12 million".
  `(?<!\\p{Script=Latin})${CURRENCY}${SPACE}${FIGURE}(?:${SPACE}${ANY_SIZE})?`,
  // The figure first: "4,500,000 dirhams", "2.4 million dirhams".
  `${NUMBER_START}${FIGURE}${SPACE}(?:${ANY_SIZE}${SPACE})?${CURRENCY}(?!\\p{Script=Latin})`,
  // A size that only money or very large counts have, with or without a currency.
  `${NUMBER_START}${FIGURE}${SPACE}${BIG}(?!\\p{Script=Latin})`,
  `${BIG}[\\p{M}]*(?:ي|ين|ان)?${SPACE}${CURRENCY}`,
];

const PASSPORT_LABEL =
  `(?:passport|${arabic('جواز')}(?:\\p{L}\\p{M}*){0,2}(?: ${arabic('السفر')})?)` +
  `(?:[ \\p{Pd}\\p{Cf}]{0,3}(?:no\\.?|num\\.?|number|#|${arabic('رقم')}))?` +
  `(?:[\\s\\p{Cf}]{0,3}(?:is|${arabic('هو')}))?[ :#=\\p{Pd}\\p{Cf}]{0,4}`;

/** Thousands written in threes, with nothing of a longer number after them. */
const GROUPED = `${DIGIT}{1,3}(?:[.,'\\u066b\\u066c\\u060c\\p{Zs}]${DIGIT}{3}(?!${DIGIT}))+(?!${NEXT})`;
const GROUPED_AMOUNTS: readonly string[] = [
  `(?<!\\p{Script=Latin})${CURRENCY}${SPACE}${GROUPED}(?:${SPACE}${ANY_SIZE})?`,
  `${NUMBER_START}${GROUPED}${SPACE}(?:${ANY_SIZE}${SPACE})?${CURRENCY}(?!\\p{Script=Latin})`,
];

type Shape = readonly [kind: string, pattern: string];

const IDENTIFIERS: readonly Shape[] = [
  ['email', '[\\p{L}\\p{M}\\p{N}._%+\\-]+@[\\p{L}\\p{M}\\p{N}.\\-]+\\.\\p{L}{2,}'],
  ['iban', `AE${GAP}${DIGIT}{2}${digits(19)}`],
  ['phone', `(?:\\+|(?<!${DIGIT})00)${PHONE_REST}`],
  ['emirates-id', `(?:784|٧٨٤|۷۸۴)${digits(12)}`],
  ['phone', `${NUMBER_START}(?:[0٠۰]|971|٩٧١|۹۷۱)${PHONE_REST}`],
  // A mobile written without its leading zero: nine digits or more from a mobile prefix.
  ['phone', `${NUMBER_START}[5٥۵]${GAP}[024568٠٢٤٥٦٨۰۲۴۵۶۸]${PHONE_REST}`],
  ['passport', `(?<=${PASSPORT_LABEL})(?:[A-Z]{1,2} ?)?${DIGIT}{6,9}`],
];

/**
 * One pass each, in this order. Money grouped in threes comes first: its last groups look like a
 * phone number, which would leave the first ones in the clear. Identifiers come before the other
 * amounts: a figure of money read before them could take the first digits of a number after it.
 */
export const SHAPE_PASSES: readonly (readonly Shape[])[] = [
  [['amount', GROUPED_AMOUNTS.join('|')]],
  IDENTIFIERS,
  [['amount', AMOUNTS.join('|')]],
];
