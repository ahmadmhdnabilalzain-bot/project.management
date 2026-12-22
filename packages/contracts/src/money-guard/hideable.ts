/**
 * The marker that stands for invisible characters between two letters, and the helper that lets
 * a token pattern read through it.
 */

/** The invisible-character marker as a pattern. */
export const MARK = '\\u0001';

/**
 * One atom of a regex source: a `\uXXXX` escape, any other escape, a whole class (escapes inside
 * it kept whole; it ends at the next unescaped bracket), a group opener, or one character. No
 * branch can overlap another, so splitting a source is linear.
 */
const REGEX_ATOM = /\\u[0-9a-f]{4}|\\.|\[(?:[^\][\\]|\\.)*\]|\(\?:|\p{L}|./gu;

/**
 * Lets the marker sit between the letters of a token or magnitude: before every letter, class or
 * literal stop of a regex source except the first.
 */
export const hideable = (source: string): string =>
  (source.match(REGEX_ATOM) ?? [])
    .map((atom, position) => {
      const isLetter = atom === '\\.' || atom.startsWith('[') || /^\p{L}$/u.test(atom);
      return position > 0 && isLetter ? `${MARK}?${atom}` : atom;
    })
    .join('');
