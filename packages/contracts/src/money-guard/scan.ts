import { GUARD_TABLE, MAGNITUDES, type GuardRow, type MagnitudeRow } from './guard-table.js';
import { normaliseForMoneyScan } from './normalize.js';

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

/** What may sit between a token and its number: spaces, a colon, equals, a bracket, or an approximation or comparison mark. */
const SEPARATOR_CHARS = '[\\s:=(~\\u2248<>#]';
/** A sign or dash before the number: hyphen, plus, minus, en dash, em dash ("AED-500", "AED \u2013 500"). */
const SIGN = '[-+\\u2212\\u2013\\u2014]\\s?';
/** A closing bracket after the token: "(AED) 500". */
const CLOSE_BRACKET = '\\)?';

/**
 * A whole number: digits with `.` or `,` groups. The report covers all of it, not just a digit.
 * The number-first shape starts only where no digit, dot or comma comes before, which keeps the
 * scan linear on a long chain of digit groups; the bare `\\d` fallback keeps `item.5 AED` caught.
 */
const NUMBER = '\\d+(?:[.,]\\d+)*';

/** `k` becomes `[kK]`: a magnitude word reads the same in any case, whatever the token row's flags. */
const anyCase = (word: string): string =>
  Array.from(word, (letter) =>
    /[a-z]/i.test(letter) ? `[${letter.toLowerCase()}${letter.toUpperCase()}]` : letter,
  ).join('');

function magnitudeSource(magnitude: MagnitudeRow): string {
  return magnitude.script === 'latin'
    ? `(?<!${LATIN_LETTER})${anyCase(magnitude.word)}(?!${LATIN_LETTER})`
    : `(?<!${ARABIC_LETTER})${magnitude.word}(?!${ARABIC_LETTER})`;
}

function tokenSource(row: GuardRow): string {
  switch (row.script) {
    case 'latin':
      return `(?<!${LATIN_LETTER})(?:${row.token})(?!${LATIN_LETTER})`;
    case 'arabic':
      return `(?<!${ARABIC_LETTER})${ARABIC_PREFIX}(?:${row.token})(?!${ARABIC_LETTER})`;
    case 'symbol':
      return `(?:${row.token})`;
  }
}

/**
 * One regex per row, with two shapes joined by `|`:
 * - token then number: `AED 500`, `$5`, `Dhs. 5,000`, `درهم 500`;
 * - number (with an optional magnitude) then token: `500 AED`, `50k AED`, `3 million dirhams`.
 * Quantifiers are bounded and never nested, so a hostile string cannot make it backtrack badly.
 */
function compileRow(row: GuardRow, magnitudes: readonly MagnitudeRow[]): RegExp {
  const token = tokenSource(row);
  const magnitude =
    magnitudes.length === 0 ? '' : `(?:\\s{0,3}(?:${magnitudes.map(magnitudeSource).join('|')}))?`;
  // A bare dash right after "Dh" or "Dhs" is a drawing code ("DH-12"), so those rows need a space first.
  const separator =
    row.bareDashMatches === false
      ? `(?:${SEPARATOR_CHARS}+(?:${SIGN})?)?`
      : `${SEPARATOR_CHARS}*(?:${SIGN})?`;
  const tokenThenNumber = `${token}${CLOSE_BRACKET}${separator}${NUMBER}`;
  const numberThenToken = `(?:(?<![\\d.,])${NUMBER}|\\d)(?:\\)|/-)?${magnitude}\\s{0,3}${token}`;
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
  return (text: string): MoneyScanResult => {
    const normalised = normaliseForMoneyScan(text);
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
}

/** The shipped scanner: the whole `GUARD_TABLE`. */
export const scanForMoney: MoneyScanner = createMoneyScanner(GUARD_TABLE);

/** True when the text holds no amount the guard can recognise. */
export const isMoneyFree = (text: string): boolean => scanForMoney(text).clean;
