/**
 * A price with no currency: "Reduce the quotation to 987654000". The table's rows need a currency
 * beside a number, so this reads a price word followed within four words by a figure of four
 * digits or more, or with thousands separators. A unit after the figure, or a reference word
 * before it, says it is not a price. A figure glued into a code or a date is never read.
 *
 * A guard rail, not a wall: a figure written before the word, or in words, is not found.
 */
import {
  INVISIBLE_MARK,
  letterFormsIn,
  normaliseForMoneyScan,
  type NormalisedText,
} from './normalize.js';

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

/** Runs of anything that is not a space or a mark that separates a figure from what is round it. */
const TOKEN = /[^\s:=()[\]{}|`±≃≅≈∼≤≥]+|\n/g;
/** Marks that decorate a word or a figure, the "/-" that closes an amount included. */
const DECORATION: ReadonlySet<string> = new Set('"\'*_~<>#+-−–—―.,!?;،؛؟/');
const SENTENCE_END = /[.!?;؛؟]/;

/**
 * The token without its decoration. Walked by hand: a pattern anchored at the end is tried from
 * every character of a long run, and so takes time with the square of its length.
 */
function undecorated(raw: string): { core: string; lead: number; suffix: string } {
  let end = raw.length;
  while (end > 0 && DECORATION.has(raw.charAt(end - 1))) end -= 1;
  let lead = 0;
  while (lead < end && DECORATION.has(raw.charAt(lead))) lead += 1;
  return { core: raw.slice(lead, end), lead, suffix: raw.slice(end) };
}

interface Token {
  readonly core: string;
  readonly endsSentence: boolean;
  readonly start: number;
  readonly end: number;
}

function tokensOf(text: string): readonly Token[] {
  return Array.from(text.matchAll(TOKEN), (found) => {
    const raw = found[0];
    const { core, lead, suffix } = undecorated(raw);
    return {
      core,
      endsSentence:
        raw === '\n' || (SENTENCE_END.test(suffix) && !ABBREVIATIONS.has(core.toLowerCase())),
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

/** The text without the marks that stand for an invisible character inside a word. */
function joined({ text, starts, ends }: NormalisedText): NormalisedText {
  if (!text.includes(INVISIBLE_MARK)) return { text, starts, ends };
  const kept = Array.from({ length: text.length }, (_, at) => at).filter(
    (at) => text[at] !== INVISIBLE_MARK,
  );
  return {
    text: kept.map((at) => text[at]).join(''),
    starts: kept.map((at) => starts[at] ?? 0),
    ends: kept.map((at) => ends[at] ?? 0),
  };
}

const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * An invisible character may hide inside a word or stand for a space, so the text is read both
 * ways. Spaces replace it unit for unit, which keeps every position.
 */
function readingsOf(input: string): readonly NormalisedText[] {
  const forms = new Set(letterFormsIn(input));
  const spaced = input.replace(INVISIBLE, (mark) => ' '.repeat(mark.length));
  const asWritten = joined(normaliseForMoneyScan(input, forms));
  return spaced === input ? [asWritten] : [asWritten, normaliseForMoneyScan(spaced, forms)];
}

function findIn(normalised: NormalisedText): { start: number; end: number } | undefined {
  const tokens = tokensOf(normalised.text);
  for (const [at, word] of tokens.entries()) {
    if (word.endsSentence || !isPriceWord(word.core)) continue;
    for (let next = at + 1; next <= at + WINDOW; next += 1) {
      const figure = tokens[next];
      const before = tokens[next - 1];
      if (figure === undefined || before === undefined) break;
      if (isPrice(before, figure, tokens[next + 1])) {
        const start = normalised.starts[word.start] ?? 0;
        return { start, end: normalised.ends[figure.end - 1] ?? start };
      }
      if (figure.endsSentence) break;
    }
  }
  return undefined;
}

/** The half-open range of the ORIGINAL text holding a price word and its figure, or undefined. */
export function findBareFigure(input: string): { start: number; end: number } | undefined {
  for (const reading of readingsOf(input)) {
    if (!/\d/.test(reading.text)) continue;
    const found = findIn(reading);
    if (found !== undefined) return found;
  }
  return undefined;
}
