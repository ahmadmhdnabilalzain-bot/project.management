/**
 * How the names the installation holds are found in free text, as people write them: either part
 * alone, joined or hyphenated, and in Arabic with or without hamza and vowel marks.
 */

/**
 * Everything is matched decomposed, so that a letter and the marks on it are separate. A name is
 * stripped of its marks and any mark may follow each letter: no mark is ever matched two ways.
 */
const MARKS = '[\\p{M}\\u0640]*';
const BETWEEN_PARTS = "[\\s\\p{Pd}'’]*";
const PART_BREAK = /[\s\p{Pd}'’]+/u;

/** Letters written for one another. A hamza is a mark once decomposed, so it needs no entry. */
const VARIANTS = ['اٱ', 'يى', 'ةه'];

/** One-letter words that Arabic writes joined to the name after them. */
const ARABIC_JOINED = 'وفبلك';

const NOT_IN_A_WORD = '(?<![\\p{L}\\p{N}]\\p{M}*)';
const AFTER_A_JOINED_WORD = `(?<=${NOT_IN_A_WORD}[${ARABIC_JOINED}]${MARKS})(?=\\p{Script=Arabic})`;
const START = `(?:${NOT_IN_A_WORD}|${AFTER_A_JOINED_WORD})`;
const END = '(?![\\p{L}\\p{N}])';

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A name as it is matched: decomposed, without marks or tatweel. */
const bare = (name: string): string => name.normalize('NFD').replace(/[\p{M}\u0640]/gu, '');

function loose(part: string): string {
  return Array.from(part)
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
    const parts = bare(name).split(PART_BREAK).filter(Boolean);
    if (parts.length === 0) continue;
    const full = parts.join(' ');
    // The whole name, however short. A very short one is matched as written, like a short part.
    if (full.length <= 2) asWritten.push([full, loose(full)]);
    else any.push([full, parts.map(loose).join(BETWEEN_PARTS)]);
    if (parts.length === 1) continue;
    for (const part of parts) {
      if (part.length >= 3) any.push([part, loose(part)]);
      else if (part.length === 2) asWritten.push([part, loose(part)]);
    }
  }
  return { any: bounded(any), asWritten: bounded(asWritten) };
}
