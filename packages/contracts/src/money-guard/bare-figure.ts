/**
 * A price with no currency: "Reduce the quotation to 987654000". The table's rows need a currency
 * beside a number, so this reads a price word followed within four words by a figure of four
 * digits or more, or with thousands separators. A unit after the figure, or a reference word
 * before it, says it is not a price. A figure glued into a code or a date is never read.
 *
 * A guard rail, not a wall: a figure written before the word, or in words, is not found.
 */
import { letterFormsIn, normaliseForMoneyScan } from './normalize.js';

export const BARE_FIGURE_RULE = 'MG-BARE';

/** How many words after the price word may hold the figure. */
const WINDOW = 4;

const ENGLISH_PRICE_WORD = /^(?:quotation|quote|price|cost|amount|value|rate|fee)s?$/i;
/** With the one-letter prefixes, the article and a possessive ending. Alefs are already bare. */
const ARABIC_PRICE_WORD =
  /^[وفبكل]{0,2}(?:ال|لل)?(?:سعر|مبلغ|(?:تكلف|قيم)(?:[هة]|ت(?=[هكن])))(?:ها|هم|كم|نا|ه|ك)?$/;

/** Four digits or more, or groups of three, with or without decimals. */
const FIGURE = /^(?:\d{4,}|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
const YEAR = /^(?:19|20)\d\d$/;

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const UNITS = words(
  'm m2 m3 mm cm km sqm cum lm l lt ltr litre litres liter liters ml l/s l/min m/s m3/h m3/hr ' +
    'kg t ton tons tonne tonnes kn mpa kpa pa bar w kw kva mw v kv ma hz rpm lux db °c % ٪ ' +
    'day days hour hours hrs week weeks month months year years pcs nos ' +
    'م م2 م3 مم سم كم متر امتار لتر كغ كجم كغم طن يوم يوما ايام ساعة ساعه شهر اشهر سنة سنه',
);

const REFERENCE_WORDS = words(
  'code ref reference item no number clause section drawing dwg page sheet level grid ' +
    'gridline chainage ch zone block room id po boq spec رقم بند مرجع رمز صفحة مخطط منسوب',
);

/** Before a year these make it a date: "issued in 2026". "price of 2000" stays a price. */
const BEFORE_YEAR = words('in since year عام سنة');

/** A full stop after these does not end a sentence. */
const ABBREVIATIONS = words('approx no ref incl excl dwg ch');

/** Runs of anything that is not space or a mark that separates a label from its value. */
const TOKEN = /[^\s\u0001:=()[\]{}]+|\n/g;
const LEADING = /^["'*_~<>#+\-−–—]+/;
const TRAILING = /(?:\/[-=]|["'*_~<>.,!?;،؛؟])+$/;
const SENTENCE_END = /[.!?;؛؟]["'*_]*$/;

interface Token {
  readonly core: string;
  readonly endsSentence: boolean;
  readonly start: number;
  readonly end: number;
}

function tokensOf(text: string): readonly Token[] {
  return Array.from(text.matchAll(TOKEN), (found) => {
    const raw = found[0];
    const core = raw.replace(TRAILING, '').replace(LEADING, '');
    const lead = Math.max(raw.indexOf(core), 0);
    return {
      core,
      endsSentence:
        raw === '\n' || (SENTENCE_END.test(raw) && !ABBREVIATIONS.has(core.toLowerCase())),
      start: found.index + lead,
      end: found.index + lead + core.length,
    };
  });
}

const isPriceWord = (core: string): boolean =>
  ENGLISH_PRICE_WORD.test(core) || ARABIC_PRICE_WORD.test(core);

const isReference = (core: string): boolean =>
  REFERENCE_WORDS.has(core.toLowerCase().replace(/^ال/, ''));

function isPrice(before: Token, figure: Token, after: Token | undefined): boolean {
  if (!FIGURE.test(figure.core) || isReference(before.core)) return false;
  if (YEAR.test(figure.core) && BEFORE_YEAR.has(before.core.toLowerCase())) return false;
  return figure.endsSentence || after === undefined || !UNITS.has(after.core.toLowerCase());
}

/** The half-open range of the ORIGINAL text holding a price word and its figure, or undefined. */
export function findBareFigure(input: string): { start: number; end: number } | undefined {
  const normalised = normaliseForMoneyScan(input, new Set(letterFormsIn(input)));
  const tokens = tokensOf(normalised.text);
  for (const [at, word] of tokens.entries()) {
    if (word.endsSentence || !isPriceWord(word.core)) continue;
    for (let next = at + 1; next <= at + WINDOW; next += 1) {
      const figure = tokens[next];
      const before = tokens[next - 1];
      if (figure === undefined || before === undefined) break;
      if (isPrice(before, figure, tokens[next + 1])) {
        const start = normalised.starts[word.start] ?? 0;
        return { start, end: normalised.ends[figure.end - 1] ?? input.length };
      }
      if (figure.endsSentence) break;
    }
  }
  return undefined;
}
