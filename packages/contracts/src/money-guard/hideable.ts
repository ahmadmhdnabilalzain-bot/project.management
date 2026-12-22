/**
 * The marker that stands for invisible characters between two letters, and the helper that lets
 * a token pattern read through it.
 */

/** The invisible-character marker as a pattern. */
export const MARK = '\\u0001';

/** Where the class that opens at `start` ends: one past its first unescaped `]`. */
function classEnd(source: string, start: number): number {
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === '\\') {
      index += 1;
    } else if (source[index] === ']') {
      return index + 1;
    }
  }
  throw new SyntaxError(`Unclosed class at ${String(start)} in a money guard pattern.`);
}

/** How many UTF-16 units the atom at `start` takes. */
function atomLength(source: string, start: number): number {
  if (source[start] === '\\') {
    return source[start + 1] === 'u' ? 6 : 2;
  }
  if (source[start] === '[') {
    return classEnd(source, start) - start;
  }
  if (source.startsWith('(?:', start)) {
    return 3;
  }
  return (source.codePointAt(start) ?? 0) > 0xffff ? 2 : 1;
}

/**
 * Splits a regex source into its atoms: a `\uXXXX` escape, any other escape, a whole class, a
 * group opener or one character. One pass, so it is linear by construction. The sources are the
 * guard's own constants, so an unclosed class is a programming error and throws.
 */
export function splitAtoms(source: string): readonly string[] {
  const atoms: string[] = [];
  for (let start = 0; start < source.length;) {
    const end = start + atomLength(source, start);
    atoms.push(source.slice(start, end));
    start = end;
  }
  return atoms;
}

/**
 * Lets the marker sit between the letters of a token or magnitude: before every letter, class or
 * literal stop of a regex source except the first.
 */
export const hideable = (source: string): string =>
  splitAtoms(source)
    .map((atom, position) => {
      const isLetter = atom === '\\.' || atom.startsWith('[') || /^\p{L}$/u.test(atom);
      return position > 0 && isLetter ? `${MARK}?${atom}` : atom;
    })
    .join('');
