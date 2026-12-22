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

const inRanges = (code: number): boolean =>
  IGNORED_RANGES.some(([low, high]) => code >= low && code <= high);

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

/** The replacement for one folded code point: '' drops it, otherwise the text to emit. */
function mapFolded(code: number, original: string): string {
  if (inRanges(code) || INVISIBLE.test(original)) {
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
  if (code >= 0xff01 && code <= 0xff5e) {
    return String.fromCharCode(code - 0xfee0); // fullwidth ASCII, including digits, letters and ＄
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
  return original;
}

/** Fullwidth forms are ordinary letters and digits in East Asian text: `mapFolded` reads them. */
const isFullwidth = (code: number): boolean => code >= 0xff01 && code <= 0xff5e;

/**
 * Compatibility folding (NFKC) reads superscript and mathematical digits, and punctuation, as
 * the plain characters a person sees. A character that folds to LETTERS (a footnote "a", "TM",
 * a mathematical capital) could glue onto a code and hide it, so it is a space unless
 * `foldLetters` asks for the letters themselves. The scanner reads a text both ways.
 */
function mapCodePoint(code: number, original: string, foldLetters: boolean): string {
  const folded = code === RIAL_SIGN ? original : original.normalize('NFKC');
  // Invisible fillers come first: some count as letters and must not become a space below.
  if (folded === original || isFullwidth(code) || INVISIBLE.test(original)) {
    return mapFolded(code, original);
  }
  if (!foldLetters && LETTER.test(folded)) {
    return ' ';
  }
  return Array.from(folded, (part) => mapFolded(part.codePointAt(0) ?? 0, part)).join('');
}

/** True when folding can change what the guard reads. */
export const hasCompatibilityForms = (input: string): boolean => input.normalize('NFKC') !== input;

export function normaliseForMoneyScan(input: string, foldLetters = false): NormalisedText {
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
    const mapped = mapCodePoint(character.codePointAt(0) ?? 0, character, foldLetters);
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
