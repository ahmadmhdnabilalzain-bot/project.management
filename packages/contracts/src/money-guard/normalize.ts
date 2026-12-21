/**
 * Text normalisation for the money guard. The guard is a guard rail, so the cheapest ways round
 * it are closed first: Arabic-Indic and fullwidth digits become ASCII, invisible bidi and
 * zero-width characters vanish, Arabic diacritics and tatweel vanish, and every alef variant
 * becomes a bare alef. A run of spaces, line breaks or one decoration mark reads as one.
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

/** Hyphen, non-breaking hyphen and figure dash read as "-", so they are part of a code too. */
const HYPHEN_VARIANTS: ReadonlySet<number> = new Set([0x2010, 0x2011, 0x2012]);

/** Alef with hamza above or below, alef madda and alef wasla all become a bare alef. */
const ALEF_VARIANTS: ReadonlySet<number> = new Set([0x0622, 0x0623, 0x0625, 0x0671]);

const inRanges = (code: number): boolean =>
  IGNORED_RANGES.some(([low, high]) => code >= low && code <= high);

/**
 * How an invisible character is read. It can be hiding inside a token ("AE<filler>D") or standing
 * where a space would be ("cost<filler>AED"), so the scanner tries both readings.
 */
export type InvisibleReading = '' | ' ';

/** Decoration whose repetition means nothing: a run reads as one, so it cannot pad out a gap. */
const REPEATABLE: ReadonlySet<string> = new Set([' ', '*', '_', '~', '=', '"', "'"]);

/** The replacement for one code point: '' drops it, otherwise the text to emit. */
function mapCodePoint(code: number, original: string, invisible: InvisibleReading): string {
  if (inRanges(code)) {
    return '';
  }
  if (INVISIBLE.test(original)) {
    return invisible;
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

export function normaliseForMoneyScan(
  input: string,
  invisible: InvisibleReading = '',
): NormalisedText {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  // Kept apart from `text`: reading the end of a growing string re-flattens it, which is quadratic.
  let last = '';
  for (const character of input) {
    const code = character.codePointAt(0) ?? 0;
    const mapped = mapCodePoint(code, character, invisible);
    const end = index + character.length;
    if (REPEATABLE.has(mapped) && mapped === last) {
      ends[ends.length - 1] = end;
      index = end;
      continue;
    }
    starts.push(...Array.from({ length: mapped.length }, () => index));
    ends.push(...Array.from({ length: mapped.length }, () => end));
    text += mapped;
    last = mapped === '' ? last : mapped.slice(-1);
    index = end;
  }
  return { text, starts, ends };
}
