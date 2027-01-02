/**
 * A price with no currency: "Reduce the quotation to 987654000". The table's rows need a currency
 * beside a number, so this reads a price word followed within four words by a figure of four
 * digits or more, or with thousands separators. A unit after the figure, or a reference word
 * before it, says it is not a price. A figure glued into a code or a date is never read.
 *
 * A guard rail, not a wall: a figure written before the word, or in words, is not found.
 */
import { INVISIBLE_MARK, letterFormsIn, normaliseForMoneyScan } from './normalize.js';

export const BARE_FIGURE_RULE = 'MG-BARE';

/** How many words after the price word may hold the figure. */
const WINDOW = 4;

const ENGLISH_PRICE_WORD = /^(?:(?:quotation|quote|price|cost|amount|value|rate|fee)s?|priced)$/i;
/** With the one-letter prefixes, the article and a possessive ending. Alefs are already bare. */
const ARABIC_PRICE_WORD =
  /^[وفبكل]{0,2}(?:ال|لل)?(?:سعر|اسعار|مبلغ|مبالغ|تكاليف|قيم|(?:تكلف|قيم)(?:[هة]|ت(?=[هكن])|ات))(?:ها|هم|كم|نا|ه|ك)?$/;

/** Four digits or more, or groups of three, with or without decimals. */
const FIGURE = /^(?:\d{4,}|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
const YEAR = /^(?:19|20)\d\d$/;

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const UNITS = words(
  'm m2 m3 mm mm2 cm km sq sqm sq.m cum l.m lm rm l lt ltr litre litres liter liters ml ' +
    'r.m l/s cfm gpm kg t ton tons tonne tonnes n kn mpa kpa pa psi bar w kw kva mw v kv ma hz ' +
    'rpm lx lux db ohm ω °c % ٪ day days hour hours hrs week weeks month months year years ' +
    'btu mah gsm kwh pcs nos nm n.m knm kn.m kn/m volt volts amp amps ampere amperes watt watts ' +
    'kilowatt khz ghz hertz dba lumen lumens mbar bars cmh cms newton newtons kj mj ppm micron ' +
    'microns degree degrees deg ohms metre metres meter meters mdmd dmd msl amsl ' +
    'بار باسكال فولت امبير واط كيلوواط هرتز لوكس نيوتن ديسيبل ملم سنتيمتر كيلومتر ' +
    'م م2 م3 مم سم كم متر امتار لتر كيلو كغ كجم كغم طن يوم يوما ايام ساعة ساعه شهر ' +
    'اشهر سنة سنه',
);

/** Units of time, which stand only under a slash: "m/s", "l/min". */
const PER = words('s min h hr');

const RINGGIT = /^R\.?M$/;

/** A unit, or units over units: "kg/m3", "N/mm2". */
function isUnit(written: string): boolean {
  // "RM" or "R.M" in capitals is the ringgit, on either side of a slash.
  if (written.split('/').some((part) => RINGGIT.test(part))) return false;
  const core = written.toLowerCase();
  if (UNITS.has(core)) return true;
  const parts = core.split('/');
  return (
    parts.length > 1 && parts.every((part, at) => UNITS.has(part) || (at > 0 && PER.has(part)))
  );
}

const REFERENCE_WORDS = words(
  'code ref reference item no number clause section drawing dwg page sheet level grid ' +
    'gridline chainage ch zone block room id po boq spec رقم بند مرجع رمز صفحة مخطط منسوب',
);

/** Before a year these make it a date: "issued in 2026". "price of 2000" stays a price. */
const BEFORE_YEAR = words('in since year عام سنة');
/** "dated 2026", "revision 2026": a date only with nothing but a space between. */
const DATING = words('dated revision rev');
/** A year after a month is a date: "your quotation of 12 Jan 2026". */
const MONTHS = words(
  'january february march april may june july august september october november december ' +
    'jan feb mar apr jun jul aug sep sept oct nov dec ' +
    'يناير فبراير مارس ابريل مايو يونيو يوليو اغسطس سبتمبر اكتوبر نوفمبر ديسمبر ' +
    'شباط اذار نيسان ايار حزيران تموز اب ايلول',
);
/** "valid till 2027". "until" alone may lead up to an amount. */
const UNTIL = words('till until');
const VALIDITY = words('valid holds held');
/** "may" is also a verb, so it dates a year only as "3 May" or "of May". */
const BEFORE_MAY = /^(?:of|in|\d{1,2}(?:st|nd|rd|th)?)$/i;
/** The Levant months of two words: "تشرين الأول", "كانون الثاني". */
const MONTH_PAIRS = words('تشرين كانون');
const ORDINALS = words('الاول الثاني');
/** "report for 2026" is a date; "agreed for 2000" may be a price. */
const DATED_FOR = words('report budget forecast plan statement summary review schedule');

/** "45 000": one to three digits, then groups of three, each after a single space. */
const LEADING_GROUP = /^\d{1,3}$/;
const NEXT_GROUP = /^\d{3}(?:\.\d+)?$/;

/** A full stop after these does not end a sentence. */
const ABBREVIATIONS = words('approx no ref incl excl dwg ch');

/** Runs of anything that is not a space or a mark that separates a figure from what is round it. */
// Punctuation written tight between a word and a figure ("cost,45000") separates them too.
const TOKEN = /(?:(?!(?<=\p{L})[.,;،؛](?=\p{Nd}))[^\s:=()[\]{}|`±≃≅≈∼≤≥])+|\n/gu;
/** Marks that decorate a word or a figure, the "/-" that closes an amount included. */
const DECORATION: ReadonlySet<string> = new Set('"\'*_~<>#+-−–—―.,!?;،؛؟/');
/** A sentence ends on one of these, whatever closing marks follow it. */
const SENTENCE_END: ReadonlySet<string> = new Set('.!?;؛؟');
const CLOSING: ReadonlySet<string> = new Set('"\'*_');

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
  /** Digits already joined across spaces, which may take another group. */
  readonly grouped?: boolean;
  /** A lone mark, such as a dash, stood between this token and the one before. */
  readonly apart: boolean;
  readonly endsSentence: boolean;
  readonly start: number;
  readonly end: number;
}

function closesSentence(suffix: string): boolean {
  let end = suffix.length;
  while (end > 0 && CLOSING.has(suffix.charAt(end - 1))) end -= 1;
  return SENTENCE_END.has(suffix.charAt(end - 1));
}

const unmarked = (core: string): string => core.replaceAll(INVISIBLE_MARK, '');

const continuesFigure = (last: Token, next: Token, text: string): boolean =>
  !last.endsSentence &&
  !next.apart &&
  /^[^\S\n]$/.test(text.slice(last.end, next.start)) &&
  (last.grouped === true || LEADING_GROUP.test(last.core)) &&
  NEXT_GROUP.test(next.core);

/** The tokens with digits grouped by single spaces joined into one figure. */
function groupedFigures(tokens: readonly Token[], text: string): readonly Token[] {
  const joined: Token[] = [];
  for (const next of tokens) {
    const last = joined.at(-1);
    if (last && continuesFigure(last, next, text)) {
      const { end, endsSentence } = next;
      const core = `${last.core},${next.core}`;
      joined[joined.length - 1] = { ...last, core, end, endsSentence, grouped: true };
    } else {
      joined.push(next);
    }
  }
  return joined;
}

/** Marks that are no word, such as a lone dash, are not counted unless they end a sentence. */
function tokensOf(text: string): readonly Token[] {
  const tokens: Token[] = [];
  let apart = false;
  for (const found of text.matchAll(TOKEN)) {
    const raw = found[0];
    const { core, lead, suffix } = undecorated(raw);
    const endsSentence =
      raw === '\n' || (closesSentence(suffix) && !ABBREVIATIONS.has(unmarked(core).toLowerCase()));
    if (core === '' && !endsSentence) {
      apart = true;
      continue;
    }
    const start = found.index + lead;
    tokens.push({ core, apart, endsSentence, start, end: start + core.length });
    apart = false;
  }
  return tokens;
}

/** Longer than any price word with its prefixes and ending. */
const LONGEST_PRICE_WORD = 16;

/**
 * An invisible character may hide inside a word or stand for a space, each one on its own. So
 * any run of the parts between the marks may be the price word.
 */
function isPriceWord(core: string): boolean {
  // Empty parts are dropped, so a long run of marks costs no more than one.
  const parts = core.split(INVISIBLE_MARK).filter((part) => part !== '');
  return parts.some((_, from) => {
    let word = '';
    for (let to = from; to < parts.length && word.length <= LONGEST_PRICE_WORD; to += 1) {
      word += parts[to] ?? '';
      if (ENGLISH_PRICE_WORD.test(word) || ARABIC_PRICE_WORD.test(word)) return true;
    }
    return false;
  });
}

const isReference = (core: string): boolean =>
  REFERENCE_WORDS.has(unmarked(core).toLowerCase().replace(/^ال/, ''));

function isYearOfDate(
  figure: string,
  before: string,
  earlier: Token | undefined,
  spaced: boolean,
): boolean {
  if (!YEAR.test(figure)) return false;
  if (BEFORE_YEAR.has(before)) return true;
  if (DATING.has(before)) return spaced;
  const previous = unmarked(earlier?.core ?? '').toLowerCase();
  if (MONTHS.has(before)) return before !== 'may' || BEFORE_MAY.test(previous);
  if (UNTIL.has(before)) return VALIDITY.has(previous);
  if (ORDINALS.has(before) && MONTH_PAIRS.has(unmarked(earlier?.core ?? ''))) return true;
  return before === 'for' && (DATED_FOR.has(previous) || VALIDITY.has(previous));
}

/** "R value", "pH value": the name of a measure, not a price word. */
const MEASURES = words('r u k g ph');
const isMeasure = (tokens: readonly Token[], at: number, word: Token, text: string): boolean => {
  const letter = tokens[at - 1];
  return (
    letter !== undefined &&
    /^values?$/i.test(unmarked(word.core)) &&
    MEASURES.has(unmarked(letter.core).toLowerCase()) &&
    // Written as one name: "Block G: value" and "Zone K. Value" are a place and then a price.
    !letter.endsSentence &&
    text.slice(letter.end, word.start) === ' ' &&
    !isReference(tokens[at - 2]?.core ?? '')
  );
};

/** "level value 12500", "easting value 495123": a setting-out figure, written straight after. */
const SETTING_OUT = words(
  'level elevation invert chainage easting northing coordinate setting-out ffl fgl sfl rl',
);
const isSettingOut = (
  tokens: readonly Token[],
  at: number,
  priceWord: number,
  text: string,
): boolean => {
  // Only the "value" itself is excused: another price word before it still names the figure.
  if (priceWord !== at - 1) return false;
  const value = tokens[at - 1];
  const name = tokens[at - 2];
  const figure = tokens[at];
  return (
    value !== undefined &&
    name !== undefined &&
    figure !== undefined &&
    /^values?$/i.test(unmarked(value.core)) &&
    SETTING_OUT.has(unmarked(name.core).toLowerCase()) &&
    !name.endsSentence &&
    text.slice(name.end, value.start) === ' ' &&
    text.slice(value.end, figure.start) === ' '
  );
};

/** The scales of a drawing. "1:45000" is no scale, and may be a price list. */
const SCALES = words('1000 1250 2000 2500 5000 10000');
const isRatio = (before: Token | undefined, figure: Token, text: string): boolean =>
  before?.core === '1' && SCALES.has(figure.core) && text.slice(before.end, figure.start) === ':';

/** The figure at `at` is no price: a reference or a date before it, or a unit after it. */
function isExcused(
  tokens: readonly Token[],
  at: number,
  figure: Token,
  text: string,
  priceWord: number,
): boolean {
  if (isRatio(tokens[at - 1], figure, text)) return true;
  if (isSettingOut(tokens, at, priceWord, text)) return true;
  const before = unmarked(tokens[at - 1]?.core ?? '').toLowerCase();
  const spaced = text.slice(tokens[at - 1]?.end ?? 0, figure.start) === ' ';
  const dated = () => isYearOfDate(figure.core, before, tokens[at - 2], spaced);
  if (!figure.apart && (isReference(before) || dated())) {
    return true;
  }
  const after = tokens[at + 1];
  if (figure.endsSentence || after === undefined || after.apart) return false;
  return isUnit(unmarked(after.core));
}

/** What renders as nothing: the default ignorables, and control characters but tabs and breaks. */
const UNSEEN = /(?:\p{Default_Ignorable_Code_Point}|[^\P{Cc}\t\n\v\f\r\u0085])+/gu;
const LETTER_BEFORE = /\p{L}\p{M}*$/u;
const DIGIT = /^\p{Nd}/u;

/**
 * Unseen characters between a letter and a figure become spaces, since no word runs into one.
 * The rest become a zero-width space, which the normaliser marks or drops. Every unit is
 * replaced by one unit, so positions in the original hold.
 */
function readable(input: string): string {
  return input.replace(UNSEEN, (run: string, at: number) => {
    // A few units on each side are enough, and keep the work linear.
    const before = input.slice(Math.max(at - 4, 0), at);
    const after = input.slice(at + run.length, at + run.length + 2);
    const splits =
      (LETTER_BEFORE.test(before) && DIGIT.test(after)) ||
      (/\p{Nd}$/u.test(before) && /^\p{L}/u.test(after));
    return (splits ? ' ' : '\u200b').repeat(run.length);
  });
}

function findIn(
  reading: string,
  forms: ReturnType<typeof letterFormsIn>,
): { start: number; end: number } | undefined {
  const normalised = normaliseForMoneyScan(reading, new Set(forms));
  if (!/\d/.test(normalised.text)) return undefined;
  const tokens = tokensOf(normalised.text);
  // Both readings are searched, so joining digits can add a refusal and never remove one.
  const found =
    findPrice(tokens, normalised.text) ??
    findPrice(groupedFigures(tokens, normalised.text), normalised.text);
  if (found === undefined) return undefined;
  const start = normalised.starts[found.word.start] ?? 0;
  return { start, end: normalised.ends[found.figure.end - 1] ?? start };
}

/** The first price word with its figure. */
function findPrice(
  tokens: readonly Token[],
  text: string,
): { word: Token; figure: Token } | undefined {
  for (const [at, word] of tokens.entries()) {
    if (word.endsSentence || !isPriceWord(word.core) || isMeasure(tokens, at, word, text)) continue;
    for (let next = at + 1; next <= at + WINDOW; next += 1) {
      const figure = tokens[next];
      if (figure === undefined) break;
      if (FIGURE.test(figure.core) && !isExcused(tokens, next, figure, text, at))
        return { word, figure };
      if (figure.endsSentence) break;
    }
  }
  return undefined;
}

/**
 * The half-open range of the ORIGINAL text holding a price word and its figure, or undefined.
 * A text with unseen characters is read a second time with each of them as a space; either
 * reading refuses.
 */
export function findBareFigure(input: string): { start: number; end: number } | undefined {
  const forms = letterFormsIn(input);
  const spaced = input.replace(UNSEEN, (run) => ' '.repeat(run.length));
  const found = findIn(readable(input), forms);
  return found ?? (spaced === input ? undefined : findIn(spaced, forms));
}
