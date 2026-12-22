/**
 * "AED" is also the site's defibrillator, and part of document and panel codes. Each rule below
 * names one shape in which the letters cannot reasonably be a price. The scanner blanks them
 * before matching. Where both readings are possible there is no rule, and the text is refused.
 */
import { hideable } from './hideable.js';
import { MAGNITUDES, type MagnitudeRow } from './magnitudes.js';

/** Things a defibrillator sits in, or a place named after it. */
const PLACE = '(?:room|station|box|cabinet|zone)s?(?![A-Za-z])';

/** The words that scale a number, from the guard's own table so that the two never differ. */
const magnitudeWords = (rows: readonly MagnitudeRow[]): string =>
  rows
    .map((row) =>
      row.script === 'latin'
        ? `${hideable(row.word)}(?![A-Za-z])`
        : `${hideable(row.word)}(?![\\u0621-\\u064A])`,
    )
    .join('|');

const MAGNITUDE = `(?:${magnitudeWords(MAGNITUDES)})`;
/** Without the lone "m", which after a number on site means metres. */
const MONEY_MAGNITUDE = `(?:${magnitudeWords(MAGNITUDES.filter((row) => row.word !== 'm'))})`;

/**
 * What can stand between a number and its currency in the guard's own patterns: anything that is
 * not a letter or a digit ("5,000/- ", "50,000+ "), and the words "in", "approx" and "circa".
 */
const filler = (excluded: string): string =>
  `(?:[^A-Za-z\\d${excluded}]|(?<![A-Za-z])(?:${hideable('in')}|${hideable('circa')}|${hideable('approx')})(?![A-Za-z])){0,16}`;

/** A number's end, then up to three magnitude words, with filler before and after each. */
const amount = (magnitude: string, least: number, excluded: string): string =>
  `\\d(?:${filler(excluded)}${magnitude}){${String(least)},3}${filler(excluded)}`;

/** Not an amount written just before: "500 AED-01" and "5k in AED room" keep their token. */
const NO_AMOUNT_BEFORE = `(?<!${amount(MAGNITUDE, 0, '')})`;

/**
 * Not before "in AED room": a number of three digits or more, a grouped or decimal one, or one
 * with a magnitude word or an attached "m" ("5m"), on the same line. "Unit 12 in AED room" and
 * "50 m in Dh zone" stay.
 */
const NO_PRICE_BEFORE = `(?<!(?:(?:\\d{3}|\\d[.,]\\d{1,3}|\\d[mM](?![A-Za-z]))${filler('\\n')}|${amount(MONEY_MAGNITUDE, 1, '\\n')}))`;

/** What may join a number to more digits: "01 500", "01'500", "01-500". */
const DIGIT_JOINER = "[ '\\u2019\\-\\u2013\\u2014_/]";

/** A label of at most `digits` digits, and nothing after it that would make it an amount. */
const label = (digits: number): string =>
  `\\d{1,${String(digits)}}(?![.,]?\\d)(?!\\s?/)(?!${DIGIT_JOINER}{1,3}\\d)(?!\\s?${MAGNITUDE})`;

export const SITE_TERM_RULES: readonly { readonly id: string; readonly source: string }[] = [
  {
    // "PTW-AED-0012", "Form AED-01": no price starts with a zero.
    id: 'zero-led-code',
    source: `(?<![A-Za-z])${NO_AMOUNT_BEFORE}AED(?=-0${label(3)})`,
  },
  {
    // "Panel DB/AED/1": the path of a distribution board.
    id: 'slash-path',
    source: `(?<=(?<![A-Za-z])${NO_AMOUNT_BEFORE}(?:S?MDB|E?DB|LP|PP|MCC)/)AED(?=/${label(2)})`,
  },
  {
    // "Unit 12 in AED room", "Block 4 | AED station", "50 m in Dh zone", all on one line.
    id: 'place-after',
    source: `(?<=(?:\\||(?<![A-Za-z])in) {0,4})${NO_PRICE_BEFORE}(?:AED|Dh)(?= ${PLACE})`,
  },
  {
    // "Cabinet in AED 1": one digit only.
    id: 'place-before',
    source: `(?<=(?<![A-Za-z])${PLACE} in )AED(?= ${label(1)})`,
  },
];

const PATTERN = new RegExp(SITE_TERM_RULES.map((rule) => `(?:${rule.source})`).join('|'), 'giu');

/** Blanks those letters, keeping the length, so that match positions stay true. */
export const blankSiteTerms = (text: string): string =>
  text.replace(PATTERN, (term) => 'x'.repeat(term.length));
