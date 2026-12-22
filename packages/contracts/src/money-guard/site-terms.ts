/**
 * "AED" is also the site's defibrillator, and part of document and panel codes. Each rule below
 * names one shape in which the letters cannot reasonably be a price. The scanner blanks them
 * before matching. Where both readings are possible there is no rule, and the text is refused.
 */

/** Things a defibrillator sits in, or a place named after it. */
const PLACE = '(?:room|station|box|cabinet|zone)s?(?![A-Za-z])';

/** Not an amount written just before: "500 AED-01" and "5k in AED room" keep their token. */
const NO_AMOUNT_BEFORE =
  '(?<!\\d[^A-Za-z\\d]{0,16}(?:(?:k|m|mn|bn|hundred|thousand|million|billion|lakh|lac|crore|in)[^A-Za-z\\d]{0,4}){0,2})';

/** A label of at most `digits` digits, and nothing after it that would make it an amount. */
const label = (digits: number): string =>
  `\\d{1,${String(digits)}}(?![.,]?\\d)(?!\\s?/)(?!\\s\\d)(?!\\s?(?:k|m|mn|bn|hundred|thousand|million|billion|lakh|lac|crore)(?![A-Za-z]))`;

export const SITE_TERM_RULES: readonly { readonly id: string; readonly source: string }[] = [
  {
    // "PTW-AED-0012", "Form AED-01": no price starts with a zero.
    id: 'zero-led-code',
    source: `(?<![A-Za-z])${NO_AMOUNT_BEFORE}AED(?=-0\\d+(?![.,]?\\d))`,
  },
  {
    // "Panel DB/AED/1": a path with a segment on both sides.
    id: 'slash-path',
    source: `(?<=[A-Za-z]/)AED(?=/${label(2)})`,
  },
  {
    // "Unit 12 in AED room", "Block 4 | AED station", "50 m in Dh zone".
    id: 'place-after',
    source: `(?<=(?:\\||(?<![A-Za-z])in)\\s{0,4})(?:AED|Dh)(?=\\s${PLACE})`,
  },
  {
    // "Cabinet in AED 1": one digit only.
    id: 'place-before',
    source: `(?<=(?<![A-Za-z])${PLACE}\\sin\\s)AED(?=\\s${label(1)})`,
  },
];

const PATTERN = new RegExp(SITE_TERM_RULES.map((rule) => `(?:${rule.source})`).join('|'), 'giu');

/** Blanks those letters, keeping the length, so that match positions stay true. */
export const blankSiteTerms = (text: string): string =>
  text.replace(PATTERN, (term) => 'x'.repeat(term.length));
