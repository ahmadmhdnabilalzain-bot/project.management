/**
 * Finds the names the installation holds in free text, as people write them: either part alone,
 * parts written together or hyphenated, and in Arabic with or without hamza, vowel marks and the
 * words written joined to a name. The text is split into words once and each is looked up in a
 * set, so the time does not grow with the number of people.
 */

/** Marks, the Arabic stretch, and characters that only steer direction or joining. */
const UNSEEN = /[\p{M}\p{Cf}\u0640]/gu;

/** Text is matched decomposed (NFD): a name is looked up without its marks. */
const bare = (text: string): string => text.normalize('NFD').replace(UNSEEN, '');

/** Letters written for one another. A hamza is a mark once decomposed, so it needs no entry. */
const folded = (text: string): string =>
  bare(text).toLowerCase().replace(/ٱ/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

/** A stored name and a text are split into words the same way. */
const WORD = /[\p{L}\p{M}\u0640]+/gu;
/** Nothing to see between two pieces: they may be one word, or two. Both readings are looked up. */
const ONLY_UNSEEN = /^\p{Cf}+$/u;
/** What may stand between two parts of one name in a text. */
const BETWEEN_PARTS = /^[\s\p{Pd}\p{Cf}'’.,_()/]*$/u;
const MOST_WORDS = 6;
/** How far a run is followed, however often unseen characters cut it. */
const MOST_PIECES = 16;

/** "and", "so", "with", "like", "for" and "the", as Arabic writes them joined to the next word. */
const ARABIC_JOINED = ['و', 'ف', 'ب', 'ل', 'ك'].flatMap((letter) => [letter, `${letter}ال`]);
const ARABIC_PREFIXES = [
  ...ARABIC_JOINED,
  ...['و', 'ف'].flatMap((first) =>
    ['ب', 'ك', 'ل'].flatMap((next) => [first + next, `${first}${next}ال`]),
  ),
  'ال',
  // "for the" drops the alef of the article.
  'لل',
  'ولل',
  'فلل',
];
const LATIN_ARTICLE = /^(?:al|el)/;

export interface FoundName {
  readonly start: number;
  readonly end: number;
}

export interface NameIndex {
  /** Where the names stand in a decomposed text, in order, never overlapping. */
  find(text: string): FoundName[];
}

interface Keys {
  readonly any: Set<string>;
  /** Names and parts of up to two letters, matched as written, so that "Li" is not every "li". */
  readonly asWritten: Set<string>;
  longest: number;
}

function addName(keys: Keys, name: string): void {
  const parts = (name.normalize('NFD').match(WORD) ?? []).map(bare).filter(Boolean);
  if (parts.length === 0) return;
  keys.longest = Math.min(MOST_WORDS, Math.max(keys.longest, parts.length));
  const add = (word: string): void => {
    if (word.length <= 2) keys.asWritten.add(word);
    else {
      const key = folded(word);
      keys.any.add(key);
      // Stored with the article and written without it.
      if (key.startsWith('ال') && key.length > 4) keys.any.add(key.slice(2));
    }
  };
  // The whole name and every run of its parts, written together.
  for (let from = 0; from < parts.length; from += 1) {
    for (let to = from + 2; to <= parts.length; to += 1) add(parts.slice(from, to).join(''));
  }
  // A part of one letter is an initial, and says nothing by itself.
  for (const part of parts) if (parts.length === 1 || part.length >= 2) add(part);
}

/** How many characters of `word` come before its `letters`-th letter, marks included. */
function offsetOf(word: string, letters: number): number {
  let seen = 0;
  for (let at = 0; at < word.length; at += 1) {
    if (/[\p{M}\p{Cf}\u0640]/u.test(word.charAt(at))) continue;
    if (seen === letters) return at;
    seen += 1;
  }
  return word.length;
}

/** Where in a single word the name starts, or `undefined` if it is no name. */
function nameStartIn(keys: Keys, word: string): number | undefined {
  const plain = bare(word);
  const key = folded(word);
  if (keys.any.has(key) || keys.asWritten.has(plain)) return 0;
  if (LATIN_ARTICLE.test(key) && key.length >= 6 && keys.any.has(key.slice(2))) return 0;
  for (const prefix of ARABIC_PREFIXES) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const short = prefix.length === 1 && keys.asWritten.has(plain.slice(1));
    const known = rest.length >= 3 && (keys.any.has(rest) || keys.any.has(`ال${rest}`));
    if (short || known) return offsetOf(word, prefix.length);
  }
  return undefined;
}

interface Word {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** The longest run of words from `at` that is one name, and how many words it takes. */
function nameAt(
  keys: Keys,
  text: string,
  words: readonly Word[],
  at: number,
): { found: FoundName; taken: number } | undefined {
  const first = words[at];
  if (!first) return undefined;
  let joined = first.text;
  let best: { found: FoundName; taken: number } | undefined;
  let parts = 1;
  for (let next = at + 1; next < at + MOST_PIECES; next += 1) {
    const word = words[next];
    const previous = words[next - 1];
    if (!word || !previous) break;
    const gap = text.slice(previous.end, word.start);
    if (!ONLY_UNSEEN.test(gap)) parts += 1;
    if (parts > keys.longest || !BETWEEN_PARTS.test(gap)) break;
    joined += word.text;
    const start = nameStartIn(keys, joined);
    if (start !== undefined) {
      best = { found: { start: first.start + start, end: word.end }, taken: next - at + 1 };
    }
  }
  if (best) return best;
  const start = nameStartIn(keys, first.text);
  return start === undefined
    ? undefined
    : { found: { start: first.start + start, end: first.end }, taken: 1 };
}

const built = new WeakMap<readonly string[], NameIndex>();

/** Built once for a list of names: the caller keeps the list while the names stay the same. */
export function nameIndex(personNames: readonly string[]): NameIndex {
  const known = built.get(personNames);
  if (known) return known;
  const keys: Keys = { any: new Set(), asWritten: new Set(), longest: 1 };
  for (const name of personNames) addName(keys, name);
  const index: NameIndex = {
    find: (text) => {
      const words = [...text.matchAll(WORD)].map((match) => ({
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
      }));
      const found: FoundName[] = [];
      for (let at = 0; at < words.length;) {
        const name = nameAt(keys, text, words, at);
        if (name) found.push(name.found);
        at += name?.taken ?? 1;
      }
      return found;
    },
  };
  built.set(personNames, index);
  return index;
}
