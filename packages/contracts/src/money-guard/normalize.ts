/**
 * Text normalisation for the money guard. The guard is a guard rail, so the cheapest ways round
 * it are closed first: Arabic-Indic and fullwidth digits become ASCII, invisible bidi and
 * zero-width characters vanish, Arabic diacritics and tatweel vanish, and every alef variant
 * becomes a bare alef. A run of spaces, of line breaks or of one decoration mark reads as one, and line
 * breaks stay apart from spaces because no amount runs across them.
 *
 * Normalisation shortens or keeps length, never grows it, and records for every kept character
 * where it came from, so a match can be reported against the ORIGINAL text.
 */

export interface NormalisedText {
  readonly text: string;
  /** For each UTF-16 unit of `text`: the start index of its source character in the original. */
  readonly starts: readonly number[];
  /** For each UTF-16 unit of `text`: the end index (exclusive) of its source character. */
  readonly ends: readonly number[];
}

/** Characters that render as nothing: zero-width, bidi controls, variation selectors, fillers, tags. */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;

/** Arabic marks that are visible but do not change the word. */
const IGNORED_RANGES: readonly (readonly [number, number])[] = [
  [0x0640, 0x0640], // tatweel
  [0x064b, 0x065f], // diacritics
  [0x0670, 0x0670], // superscript alef
];

const SPACE_CODES: ReadonlySet<number> = new Set([
  0x00a0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009,
  0x200a, 0x202f, 0x205f, 0x3000,
]);

/** Vertical tab and form feed included: what a reader sees as a new line. */
const LINE_BREAKS: ReadonlySet<number> = new Set([0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]);

/** The rial sign is a row of the guard table, and compatibility folding would spell it out. */
const RIAL_SIGN = 0xfdfc;

/** Hyphen, non-breaking hyphen and figure dash read as "-", so they are part of a code too. */
const HYPHEN_VARIANTS: ReadonlySet<number> = new Set([0x2010, 0x2011, 0x2012]);

/** Alef with hamza above or below, alef madda and alef wasla all become a bare alef. */
const ALEF_VARIANTS: ReadonlySet<number> = new Set([0x0622, 0x0623, 0x0625, 0x0671]);

const inRanges = (
  code: number,
  ranges: readonly (readonly [number, number])[] = IGNORED_RANGES,
): boolean => ranges.some(([low, high]) => code >= low && code <= high);

const isAccent = (character: string): boolean =>
  inRanges(character.codePointAt(0) ?? 0, ACCENT_RANGES);

/**
 * Stands for invisible characters found between two letters, the one place where they matter:
 * they may hide inside a word ("AE<filler>D") or stand for a space ("cost<filler>AED"), even both
 * in one text. The patterns read it both ways: skipped inside a word, a boundary beside one.
 * Anywhere else an invisible character changes no boundary and is dropped.
 */
export const INVISIBLE_MARK = '\u0001';

const LETTER = /\p{L}/u;

/** Decoration whose repetition means nothing: a run reads as one, so it cannot pad out a gap. */
const REPEATABLE: ReadonlySet<string> = new Set([
  ' ',
  '\n',
  '*',
  '_',
  '~',
  '=',
  '"',
  "'",
  '`',
  '|',
]);

/** Accents typed as separate marks (the combining blocks). Arabic marks are in `IGNORED_RANGES`. */
const ACCENT_RANGES: readonly (readonly [number, number])[] = [
  [0x0300, 0x036f],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x20d0, 0x20f0],
  [0xfe20, 0xfe2f],
];
const LATIN = /\p{Script=Latin}/u;

/** Curly and angle quotation marks read as the straight ones. */
const DOUBLE_QUOTES: ReadonlySet<number> = new Set([
  0x00ab, 0x00bb, 0x201c, 0x201d, 0x201e, 0x201f,
]);
const SINGLE_QUOTES: ReadonlySet<number> = new Set([
  0x2018, 0x2019, 0x201a, 0x201b, 0x2039, 0x203a,
]);

/** An accented Latin letter as its base letter, so "AÉD" reads as "AED". */
function withoutAccent(code: number, original: string): string {
  return code > 0x7f && LATIN.test(original)
    ? Array.from(original.normalize('NFD'))
        .filter((part) => !isAccent(part))
        .join('')
    : original;
}

/** The replacement for one folded code point: '' drops it, otherwise the text to emit. */
function mapFolded(code: number, original: string): string {
  if (inRanges(code) || INVISIBLE.test(original) || isAccent(original)) {
    return '';
  }
  if (code >= 0x0660 && code <= 0x0669) {
    return String.fromCharCode(0x30 + code - 0x0660); // Arabic-Indic digits
  }
  if (code >= 0x06f0 && code <= 0x06f9) {
    return String.fromCharCode(0x30 + code - 0x06f0); // Extended Arabic-Indic digits
  }
  if (code === 0x066b) {
    return '.'; // Arabic decimal separator
  }
  if (code === 0x066c) {
    return ','; // Arabic thousands separator
  }
  if (LINE_BREAKS.has(code)) {
    return '\n';
  }
  if (SPACE_CODES.has(code) || /\s/.test(original)) {
    return ' ';
  }
  if (HYPHEN_VARIANTS.has(code)) {
    return '-';
  }
  if (ALEF_VARIANTS.has(code)) {
    return 'ا';
  }
  if (DOUBLE_QUOTES.has(code)) {
    return '"';
  }
  if (SINGLE_QUOTES.has(code)) {
    return "'";
  }
  return withoutAccent(code, original);
}

/**
 * The ways a letter can be written other than plainly: raised (a footnote "a", "TM"), full
 * width, or styled (mathematical capitals, ligatures, Arabic presentation forms).
 */
export type LetterForm = 'raised' | 'wide' | 'styled';

const RAISED = /[\p{Lm}\u00aa\u00ba\u2120\u2122]/u;

/** The form of a character that compatibility folding turns into letters, else undefined. */
function letterFormOf(original: string, folded: string): LetterForm | undefined {
  if (folded === original || INVISIBLE.test(original) || !LETTER.test(folded)) {
    return undefined;
  }
  if (RAISED.test(original)) {
    return 'raised';
  }
  const code = original.codePointAt(0) ?? 0;
  return code >= 0xff00 && code <= 0xffef ? 'wide' : 'styled';
}

const fold = (code: number, original: string): string =>
  code === RIAL_SIGN ? original : original.normalize('NFKC');

/** The letter forms a text uses, in the order they first appear. */
export function letterFormsIn(input: string): readonly LetterForm[] {
  const forms = new Set<LetterForm>();
  if (input.normalize('NFKC') !== input) {
    for (const character of input) {
      const folded = fold(character.codePointAt(0) ?? 0, character);
      const form = letterFormOf(character, folded);
      if (form !== undefined) {
        forms.add(form);
      }
    }
  }
  return [...forms];
}

/**
 * Compatibility folding (NFKC) reads superscript digits and punctuation as the plain characters
 * a person sees. Letters in an unusual form are read only when `readForms` holds that form; else
 * they are a space, so they cannot glue onto a code and hide it.
 */
function mapCodePoint(code: number, original: string, readForms: ReadonlySet<LetterForm>): string {
  const folded = fold(code, original);
  // Invisible fillers come first: some count as letters and must not become a space below.
  // An accented letter is not folded by NFKC into another letter; `mapFolded` strips it.
  if (folded === original || INVISIBLE.test(original)) {
    return mapFolded(code, original);
  }
  const form = letterFormOf(original, folded);
  if (form !== undefined && !readForms.has(form)) {
    return ' ';
  }
  return Array.from(folded, (part) => mapFolded(part.codePointAt(0) ?? 0, part)).join('');
}

export function normaliseForMoneyScan(
  input: string,
  readForms: ReadonlySet<LetterForm> = new Set(),
): NormalisedText {
  // Collected in an array: reading the end of a growing string re-flattens it, which is quadratic.
  const units: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const push = (unit: string, start: number, end: number): void => {
    units.push(unit);
    starts.push(start);
    ends.push(end);
  };
  let index = 0;
  let invisibleSeen = false;
  for (const character of input) {
    const mapped = mapCodePoint(character.codePointAt(0) ?? 0, character, readForms);
    const end = index + character.length;
    const last = units.at(-1) ?? '';
    if (mapped === '') {
      invisibleSeen ||= INVISIBLE.test(character);
    } else if (REPEATABLE.has(mapped) && mapped === last) {
      ends[ends.length - 1] = end;
      invisibleSeen = false;
    } else {
      if (invisibleSeen && LETTER.test(last) && LETTER.test(mapped)) {
        push(INVISIBLE_MARK, index, index);
      }
      invisibleSeen = false;
      // One entry per UTF-16 unit, so `units` indexes match the positions in the joined text.
      for (let offset = 0; offset < mapped.length; offset += 1) {
        push(mapped.charAt(offset), index, end);
      }
    }
    index = end;
  }
  return { text: units.join(''), starts, ends };
}
