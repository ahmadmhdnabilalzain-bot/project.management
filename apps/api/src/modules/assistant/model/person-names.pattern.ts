/**
 * How the names the installation holds are found in free text, as people write them: either part
 * alone, joined or hyphenated, and in Arabic with or without hamza and vowel marks.
 */

/** Vowel marks, the tatweel, and other marks written on a letter. */
const MARKS = '[\\p{M}\\u0640]*';
const BETWEEN_PARTS = "[\\s\\p{Pd}'’]*";
const PART_BREAK = /[\s\p{Pd}'’]+/u;

/** Letters that are written for one another. */
const VARIANTS = ['اأإآٱ', 'يىئ', 'ةه', 'وؤ'];

/** One-letter words that Arabic writes joined to the name after them. */
const ARABIC_JOINED = 'وفبلك';

const START = `(?:(?<![\\p{L}\\p{N}\\p{M}])|(?<=(?<![\\p{L}])[${ARABIC_JOINED}])(?=\\p{Script=Arabic}))`;
const END = '(?![\\p{L}\\p{N}\\p{M}])';

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function loose(part: string): string {
  const letters = [...part.replace(/[\u064B-\u065F\u0670\u0640]/g, '')];
  return letters
    .map((letter) => {
      const alike = VARIANTS.find((group) => group.includes(letter));
      return (alike === undefined ? escaped(letter) : `[${alike}]`) + MARKS;
    })
    .join('');
}

const bounded = (alternatives: readonly (readonly [word: string, pattern: string])[]) => {
  if (alternatives.length === 0) return undefined;
  const longestFirst = [...new Map(alternatives)].sort(([a], [b]) => b.length - a.length);
  return `${START}(?:${longestFirst.map(([, pattern]) => pattern).join('|')})${END}`;
};

export interface NamePatterns {
  /** Matched without regard to case. */
  readonly any: string | undefined;
  /** Names and parts of up to two letters, matched as written, so that "Li" is not every "li". */
  readonly asWritten: string | undefined;
}

export function namePatterns(personNames: readonly string[]): NamePatterns {
  const any: [string, string][] = [];
  const asWritten: [string, string][] = [];
  for (const name of personNames) {
    const parts = name.normalize('NFC').split(PART_BREAK).filter(Boolean);
    if (parts.length === 0) continue;
    const full = parts.join(' ');
    // The whole name, however short. A very short one is matched as written, like a short part.
    if (full.length <= 2) asWritten.push([full, escaped(full)]);
    else any.push([full, parts.map(loose).join(BETWEEN_PARTS)]);
    if (parts.length === 1) continue;
    for (const part of parts) {
      if (part.length >= 3) any.push([part, loose(part)]);
      else if (part.length === 2) asWritten.push([part, escaped(part)]);
    }
  }
  return { any: bounded(any), asWritten: bounded(asWritten) };
}
