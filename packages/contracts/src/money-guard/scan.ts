import { BARE_FIGURE_RULE, findBareFigure } from './bare-figure.js';
import { GUARD_TABLE, type GuardRow } from './guard-table.js';
import { MAGNITUDES, type MagnitudeRow } from './magnitudes.js';
import { hideable, MARK } from './hideable.js';
import { blankSiteTerms } from './site-terms.js';
import {
  letterFormsIn,
  normaliseForMoneyScan,
  type LetterForm,
  type NormalisedText,
} from './normalize.js';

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

/**
 * The longest text the guard reads, in UTF-16 units. A longer text is refused unread: skipping
 * it would be a way round the guard. Every guarded contract field declares a maximum within it.
 */
export const MONEY_GUARD_MAX_LENGTH = 10_000;
/** Not an amount: the text is over the length the guard reads, so it is refused unread. */
export const TOO_LONG_RULE = 'MG-LENGTH';
/**
 * The longest text after compatibility folding, which can grow one character into eighteen.
 * Twice the raw limit leaves room for pasted ligatures and bounds the running time.
 */
const MAX_FOLDED_LENGTH = 2 * MONEY_GUARD_MAX_LENGTH;

/** Letters that glue onto a Latin token and make it part of another word ("Dhabi", "USDA"). */
const LATIN_LETTER = '[A-Za-z\\u00C0-\\u024F]';
/** Arabic letters after normalisation: hamza to yeh, wasla-less alef forms, and the extended range. */
const ARABIC_LETTER = '[\\u0621-\\u064A\\u0671-\\u06D3\\u06FA-\\u06FF]';
/** Arabic one-letter prefixes (wa, fa, bi, ka, li) and the article: "بالدرهم" is still "dirham". */
const ARABIC_ARTICLE = `ا${MARK}?ل${MARK}?`;
const ARABIC_PREFIX = `(?:(?:[وفبكل]${MARK}?){1,2}(?:${ARABIC_ARTICLE})?|${ARABIC_ARTICLE})?`;

/**
 * What may sit between a token and its number. Spaces, punctuation that only decorates (colon,
 * equals, brackets, quotes, markdown emphasis) and marks of approximation or comparison.
 */
const MARKS = ' \\u0001,|`:=()\\[\\]{}~\\u00b1\\u2243\\u2245\\u2248\\u223c\\u2264\\u2265<>#*"\'';
/** Signs that no drawing code uses: plus, minus, en dash, em dash, horizontal bar. */
const LONG_SIGNS = '+\\u2212\\u2013\\u2014\\u2015';
/** Punctuation that drawing codes do use ("DH-12", "DH/12", "DH_12"). */
const CODE_PUNCTUATION = '\\-/_';

/** `k` becomes `[kK]`: a word reads the same in any case, whatever the token row's flags. */
const anyCase = (word: string): string =>
  Array.from(word, (letter) =>
    /[a-z]/i.test(letter) ? `[${letter.toLowerCase()}${letter.toUpperCase()}]` : letter,
  ).join('');

/**
 * Words that only soften the amount: "AED approx. 500". Matched whole, never letter by letter.
 * `dot` says which full stop may close "approx": the separator has its own run of dots, so
 * there the word may not take a stop that the run could take as well.
 */
const approximation = (dot: string): string =>
  `(?:${hideable(anyCase('approx'))}${dot}|${hideable(anyCase('circa'))})`;

/** "500 in AED". Only between a number and its token. */
const IN_WORD = `(?<![A-Za-z])${hideable(anyCase('in'))}(?![A-Za-z])`;

/** The words that write an amount out again, in English: whole words, in any case. */
const ENGLISH_NUMBER_WORDS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion'.split(
    ' ',
  );

/**
 * The same in Arabic, after normalisation. Whole forms, never stems: "الف" begins "الفني"
 * (technical) and "الفحص" (inspection). "احد" alone is left out, as "الأحد" is Sunday.
 */
const ARABIC_NUMBER_WORDS = [
  'واحد[هة]?',
  'احدى',
  'اثن(?:ان|ين|تان|تين|ا|ي|تا|تي)',
  '(?:ثلاث|اربع|خمس|ست|سبع|تسع|عشر)[هة]?',
  'ثمان(?:ي|ي[هة])?',
  '(?:عشر|ثلاث|اربع|خمس|ست|سبع|ثمان|تسع)(?:ون|ين)',
  '(?:ثلاث|اربع|خمس|ست|سبع|ثمان|ثماني|تسع)?(?:مئ[هة]|مائ[هة])',
  '(?:مئت|مائت)(?:ان|ين|ا|ي)',
  'الف(?:ا|ان|ين)?',
  'الاف',
  'مليون(?:ان|ين)?',
  'ملايين',
  'مليار(?:ان|ين|ات)?',
];

/** "and", "by" or "so" written onto a number word. Not the article: "الاثنين" is Monday. */
const ARABIC_NUMBER_PREFIX = `(?:[وفب]${MARK}?)?`;

const NUMBER_WORD = [
  `(?<!${LATIN_LETTER})(?:${ENGLISH_NUMBER_WORDS.map((word) => hideable(anyCase(word))).join('|')})(?!${LATIN_LETTER})`,
  `(?<!${ARABIC_LETTER})${ARABIC_NUMBER_PREFIX}(?:${ARABIC_NUMBER_WORDS.map(hideable).join('|')})(?!${ARABIC_LETTER})`,
].join('|');

/**
 * One bracketed run of letters between a number and its token that writes the amount out again,
 * the usual contract style: "5,000 (five thousand) dirhams", "AED (five thousand) 5,000". It must
 * hold a number word, so that a site remark ("(near lift)") joins nothing. Bounded, and it cannot
 * hold a bracket or a digit: each opening bracket matches one way only, and figures in a bracket
 * are read by the plain rules.
 */
const BRACKETED_WORDS = `[(\\[{](?=[^()\\[\\]{}]{0,160}?(?:${NUMBER_WORD}))[A-Za-z\\u00C0-\\u024F\\u0621-\\u064A\\u0671-\\u06D3 \\u0001,\\-]{1,160}[)\\]}]`;

/**
 * The gap between a token and its number. When a glued dash is part of a code, the gap may not
 * START with code punctuation; after a space or a mark it may hold anything.
 */
function separatorSource(row: GuardRow): string {
  // A run of dots ("AED...500"): each dot here has a dot or a space after it, and the last dot
  // before a digit is read by the tail. One loop whose choices never overlap, so every
  // character matches one way only and a near miss cannot backtrack.
  const dot = `\\.(?=[.\\s])`;
  const words = approximation(`(?:\\.(?![.\\s]))?`);
  const loop = `(?:[${MARKS}${LONG_SIGNS}${CODE_PUNCTUATION}]|${words}|${dot})*`;
  return row.bareDashMatches === false ? `(?:(?:[${MARKS}${LONG_SIGNS}]|${dot})${loop})?` : loop;
}

/**
 * A whole number: digits with `.` or `,` groups. The report covers all of it, not just a digit.
 * The number-first shape starts only where no digit, dot or comma comes before, which keeps the
 * scan linear on a long chain of digit groups; the bare `\\d` fallback keeps `item.5 AED` caught.
 */
const NUMBER = '\\d+(?:[.,]\\d+)*';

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
const DASH = '[\\-\\u2212\\u2013\\u2014\\u2015]';
const TIGHT_DASH = `(?<!\\s)${DASH}(?!\\s)`;
/** "3 hundred thousand": a number may carry several magnitude words. */
const MAX_MAGNITUDES = 3;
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
  // Autocorrect turns the "/-" suffix into "/" and a longer dash, so any dash closes it.
  const slashes =
    row.bareDashMatches === false ? `/(?:=|${DASH})` : `[/_]|(?<=/)${DASH}|(?<!/)${TIGHT_DASH}`;
  const marks = '[ \\u0001|`=+)\\]{}~\\u00b1\\u2243\\u2245\\u2248\\u223c\\u2264\\u2265<>#*"\']';
  return `(?:${marks}|${approximation('\\.?')}|${IN_WORD}|${slashes}){0,${String(MAX_GAP)}}`;
}

const flagsOf = (row: GuardRow): string => (row.caseInsensitive ? 'iu' : 'u');

/**
 * For a row that asks a minimum of its number: "50k AEDs" and "AEDs 5 million" are amounts
 * however short the number is. A lone "m" is left out, because "AEDs 30 m apart" means metres.
 */
function scaledShapes(
  token: string,
  separator: string,
  closed: string,
  gap: string,
  magnitudes: readonly MagnitudeRow[],
): readonly string[] {
  const scaling = magnitudes.filter((magnitude) => magnitude.word !== 'm');
  if (scaling.length === 0) {
    return [];
  }
  const magnitude = `(?:${scaling.map(magnitudeSource).join('|')})`;
  return [
    `${token}${separator}${NUMBER}${gap}${magnitude}`,
    `(?<![\\d.,])${NUMBER}${gap}(?:${magnitude}${gap}){1,${String(MAX_MAGNITUDES)}}${closed}`,
  ];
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
  const number = row.amount ?? NUMBER;
  const afterBracket = `[${MARKS}${LONG_SIGNS}]{0,${String(MAX_GAP)}}`;
  const separator = `${separatorSource(row)}(?:${BRACKETED_WORDS}${afterBracket})?(?:\\.(?=\\d))?`;
  const tokenThenNumber = `${token}${separator}${number}`;
  // An opening bracket counts only when it closes round the token: "500 (AED)", not "2 (AED station)".
  const inside = `[ *_"'\`]{0,4}`;
  const closed = `(?:[(\\[{]${inside}${token}${inside}[)\\]}]|${token})`;
  const gap = gapSource(row);
  const words = `(?:${BRACKETED_WORDS}${gap})?`;
  const anyDigit = row.amount === undefined ? '|\\d' : '';
  const numberThenToken = `(?:(?<![\\d.,])${number}${anyDigit})${gap}${magnitude === undefined ? '' : `(?:${magnitude}${gap}){0,${String(MAX_MAGNITUDES)}}`}${words}${closed}`;
  const scaled =
    row.amount === undefined ? [] : scaledShapes(token, separator, closed, gap, magnitudes);
  return new RegExp(
    [tokenThenNumber, numberThenToken, ...scaled].map((shape) => `(?:${shape})`).join('|'),
    flagsOf(row),
  );
}

/**
 * The ways one text is read; any of them finding money refuses it. Plainly first, with every
 * letter in an unusual form blank; then once per form, so a code is read in its own form
 * whatever else is glued to it; then with all of them, for a code that mixes forms. A text with
 * no such letters is read once.
 */
function readingsOf(text: string): readonly ReadonlySet<LetterForm>[] {
  const forms = letterFormsIn(text);
  const single = forms.map((form) => new Set([form]));
  return [new Set(), ...single, ...(forms.length > 1 ? [new Set(forms)] : [])];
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
  const compiled = rows.map((row) => ({
    id: row.id,
    // Cheap first test: a row whose token is nowhere in the text cannot match, so its full
    // pattern, which starts at every digit, is not run.
    token: new RegExp(tokenSource(row), flagsOf(row)),
    pattern: compileRow(row, magnitudes),
  }));
  const scanReading = (text: string, normalised: NormalisedText): MoneyScanResult => {
    const read = blankSiteTerms(normalised.text);
    if (!/\d/.test(read)) {
      return CLEAN;
    }
    let best: { ruleId: string; index: number; length: number } | undefined;
    for (const { id, token, pattern } of compiled) {
      if (!token.test(read)) {
        continue;
      }
      const found = pattern.exec(read);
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
  return (text: string): MoneyScanResult => {
    if (text.length > MONEY_GUARD_MAX_LENGTH || text.normalize('NFKC').length > MAX_FOLDED_LENGTH) {
      return { clean: false, match: { ruleId: TOO_LONG_RULE, start: 0, end: text.length } };
    }
    for (const readForms of readingsOf(text)) {
      const result = scanReading(text, normaliseForMoneyScan(text, readForms));
      if (!result.clean) {
        return result;
      }
    }
    return CLEAN;
  };
}

const scanTable = createMoneyScanner(GUARD_TABLE);

/** The shipped scanner: the whole `GUARD_TABLE`, then a figure that follows a price word. */
export const scanForMoney: MoneyScanner = (text) => {
  const result = scanTable(text);
  if (!result.clean) {
    return result;
  }
  const bare = findBareFigure(text);
  return bare === undefined
    ? result
    : { clean: false, match: { ruleId: BARE_FIGURE_RULE, ...bare } };
};

/** True when the text holds no amount the guard can recognise. */
export const isMoneyFree = (text: string): boolean => scanForMoney(text).clean;
