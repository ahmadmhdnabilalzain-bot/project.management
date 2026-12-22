import { GUARD_TABLE, MAGNITUDES, type GuardRow, type MagnitudeRow } from './guard-table.js';
import { INVISIBLE_MARK, normaliseForMoneyScan, type NormalisedText } from './normalize.js';

/** Where in the ORIGINAL text a rule hit, as a half-open UTF-16 range, and which table row did. */
export interface MoneyMatch {
  readonly ruleId: string;
  readonly start: number;
  readonly end: number;
}

export type MoneyScanResult =
  { readonly clean: true } | { readonly clean: false; readonly match: MoneyMatch };

export type MoneyScanner = (text: string) => MoneyScanResult;

const CLEAN: MoneyScanResult = { clean: true };

/** Letters that glue onto a Latin token and make it part of another word ("Dhabi", "USDA"). */
const LATIN_LETTER = '[A-Za-z\\u00C0-\\u024F]';
/** Arabic letters after normalisation: hamza to yeh, wasla-less alef forms, and the extended range. */
const ARABIC_LETTER = '[\\u0621-\\u064A\\u0671-\\u06D3\\u06FA-\\u06FF]';
/** Arabic one-letter prefixes (wa, fa, bi, ka, li) and the article: "بالدرهم" is still "dirham". */
const ARABIC_PREFIX = '(?:[وفبكل]{1,2}(?:ال)?|ال)?';

/** The invisible-character marker as a pattern. */
const MARK = '\\u0001';

/**
 * Lets the marker sit between the letters of a Latin or Arabic token or magnitude: before every
 * letter, class or literal stop of a regex source except the first. Escapes are kept whole.
 */
const REGEX_ATOM = /\\u[0-9a-f]{4}|\\.|\[[^\]]*\]|\(\?:|\p{L}|./gu;
const hideable = (source: string): string =>
  (source.match(REGEX_ATOM) ?? [])
    .map((atom, position) => {
      const isLetter = atom === '\\.' || atom.startsWith('[') || /^\p{L}$/u.test(atom);
      return position > 0 && isLetter ? `${MARK}?${atom}` : atom;
    })
    .join('');

/**
 * What may sit between a token and its number. Spaces, punctuation that only decorates (colon,
 * equals, brackets, quotes, markdown emphasis) and marks of approximation or comparison.
 */
const MARKS = '\\s\\u0001:=()\\[\\]{}~\\u00b1\\u2243\\u2245\\u2248\\u223c\\u2264\\u2265<>#*"\'';
/** Signs that no drawing code uses: plus, minus, en dash, em dash, horizontal bar. */
const LONG_SIGNS = '+\\u2212\\u2013\\u2014\\u2015';
/** Punctuation that drawing codes do use ("DH-12", "DH/12", "DH_12"). */
const CODE_PUNCTUATION = '\\-/_';

/** `k` becomes `[kK]`: a word reads the same in any case, whatever the token row's flags. */
const anyCase = (word: string): string =>
  Array.from(word, (letter) =>
    /[a-z]/i.test(letter) ? `[${letter.toLowerCase()}${letter.toUpperCase()}]` : letter,
  ).join('');

/** Words that only soften the amount: "AED approx. 500". Matched whole, never letter by letter. */
const APPROXIMATION = `(?:${hideable(anyCase('approx'))}\\.?|${hideable(anyCase('circa'))})`;

/**
 * The gap between a token and its number. When a glued dash is part of a code, the gap may not
 * START with code punctuation; after a space or a mark it may hold anything.
 */
function separatorSource(row: GuardRow): string {
  const any = `(?:[${MARKS}${LONG_SIGNS}${CODE_PUNCTUATION}]|${APPROXIMATION})*`;
  return row.bareDashMatches === false ? `(?:(?:[${MARKS}${LONG_SIGNS}]|\\.(?=\\s))${any})?` : any;
}

/**
 * A whole number: digits with `.` or `,` groups. The report covers all of it, not just a digit.
 * The number-first shape starts only where no digit, dot or comma comes before, which keeps the
 * scan linear on a long chain of digit groups; the bare `\\d` fallback keeps `item.5 AED` caught.
 */
const NUMBER = '\\d+(?:[.,\\u0001]\\d+)*';

function magnitudeSource(magnitude: MagnitudeRow): string {
  return magnitude.script === 'latin'
    ? `(?<!${LATIN_LETTER})${hideable(anyCase(magnitude.word))}(?!${LATIN_LETTER})`
    : `(?<!${ARABIC_LETTER})${hideable(magnitude.word)}(?!${ARABIC_LETTER})`;
}

function tokenSource(row: GuardRow): string {
  switch (row.script) {
    case 'latin':
      return `(?<!${LATIN_LETTER})(?:${hideable(row.token)})(?!${LATIN_LETTER})`;
    case 'arabic':
      return `(?<!${ARABIC_LETTER})${ARABIC_PREFIX}(?:${hideable(row.token)})(?!${ARABIC_LETTER})`;
    case 'symbol':
      return `(?:${row.token})`;
  }
}

/** A dash written tight between a number and its token: "500-AED", never "Level 2 - AED". */
const TIGHT_DASH = '(?<!\\s)[\\-\\u2212\\u2013\\u2014\\u2015](?!\\s)';
/** The bound on the number-first gap: enough for "** " and the like, and it keeps the scan linear. */
const MAX_GAP = 16;

/**
 * The gap between a number and its token: closing brackets, emphasis, quotes, "/-" and marks.
 * Sentence punctuation (colon, comma, full stop) and a spaced dash separate two statements
 * ("Level 2: AED cabinets"), so they are not part of it.
 */
function gapSource(row: GuardRow): string {
  // Each character of a gap must have exactly one way to match, or a near miss backtracks
  // exponentially. So "/-" and "/=" are one unit only where "/" cannot stand alone.
  const slashes =
    row.bareDashMatches === false ? `/${MARK}?[-=]` : `[/_]|(?<=/)-|(?<!/)${TIGHT_DASH}`;
  const marks = '[\\s\\u0001=+)\\]{}~\\u00b1\\u2243\\u2245\\u2248\\u223c\\u2264\\u2265<>#*"\']';
  return `(?:${marks}|${APPROXIMATION}|${slashes}){0,${String(MAX_GAP)}}`;
}

/**
 * One regex per row, with two shapes joined by `|`:
 * - token then number: `AED 500`, `$5`, `Dhs. 5,000`, `[AED] 500`, `AED .75`;
 * - number (with an optional magnitude) then token: `500 AED`, `50k AED`, `500 (AED)`.
 * No quantifier is nested over an ambiguous choice, and only a token starts an unbounded run,
 * so the running time stays linear on hostile input (`scan-evasion.test.ts`).
 */
function compileRow(row: GuardRow, magnitudes: readonly MagnitudeRow[]): RegExp {
  const token = tokenSource(row);
  const magnitude =
    magnitudes.length === 0 ? undefined : `(?:${magnitudes.map(magnitudeSource).join('|')})`;
  const tokenThenNumber = `${token}${separatorSource(row)}(?:\\.(?=${MARK}?\\d)${MARK}?)?${NUMBER}`;
  // An opening bracket counts only when it closes round the token: "500 (AED)", not "2 (AED station)".
  const inside = `[\\s\\u0001*_"']{0,4}`;
  const closed = `(?:[(\\[{]${inside}${token}${inside}[)\\]}]|${token})`;
  const gap = gapSource(row);
  const numberThenToken = `(?:(?<![\\d.,\\u0001])${NUMBER}|\\d)${gap}${magnitude === undefined ? '' : `(?:${magnitude}${gap})?`}${closed}`;
  return new RegExp(`(?:${tokenThenNumber}|${numberThenToken})`, row.caseInsensitive ? 'iu' : 'u');
}

/**
 * Builds a scanner over a table. The shipped scanner uses `GUARD_TABLE`; the mutation test builds
 * one with a row removed to prove that every row is load-bearing.
 *
 * Pure and synchronous: it holds no state between calls. Text with no digit cannot hold an
 * amount, so it returns before any pattern runs.
 */
export function createMoneyScanner(
  rows: readonly GuardRow[],
  magnitudes: readonly MagnitudeRow[] = MAGNITUDES,
): MoneyScanner {
  const compiled = rows.map((row) => ({ id: row.id, pattern: compileRow(row, magnitudes) }));
  const scanReading = (text: string, normalised: NormalisedText): MoneyScanResult => {
    if (!/\d/.test(normalised.text)) {
      return CLEAN;
    }
    let best: { ruleId: string; index: number; length: number } | undefined;
    for (const { id, pattern } of compiled) {
      const found = pattern.exec(normalised.text);
      if (found !== null && (best === undefined || found.index < best.index)) {
        best = { ruleId: id, index: found.index, length: found[0].length };
      }
    }
    if (best === undefined) {
      return CLEAN;
    }
    const start = normalised.starts[best.index];
    const end = normalised.ends[best.index + best.length - 1];
    if (start === undefined || end === undefined) {
      // Unreachable: every normalised unit has a source range. Fail closed rather than pass the text.
      return { clean: false, match: { ruleId: best.ruleId, start: 0, end: text.length } };
    }
    return { clean: false, match: { ruleId: best.ruleId, start, end } };
  };
  // Two readings, and either one refuses. The marked one sees an invisible character as a possible
  // boundary; the joined one has none at all, so it cannot split any word, suffix or number.
  return (text: string): MoneyScanResult => {
    const marked = normaliseForMoneyScan(text);
    const result = scanReading(text, marked);
    return result.clean && marked.text.includes(INVISIBLE_MARK)
      ? scanReading(text, normaliseForMoneyScan(text, ''))
      : result;
  };
}

/** The shipped scanner: the whole `GUARD_TABLE`. */
export const scanForMoney: MoneyScanner = createMoneyScanner(GUARD_TABLE);

/** True when the text holds no amount the guard can recognise. */
export const isMoneyFree = (text: string): boolean => scanForMoney(text).clean;
