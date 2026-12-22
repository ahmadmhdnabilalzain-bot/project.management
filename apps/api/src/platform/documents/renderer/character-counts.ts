/** How texts are compared: by how often each drawn character occurs, not by their order. */

// Mirrored pairs are swapped in the text of a right-to-left run: each pair counts as one.
const MIRRORED: Readonly<Record<string, string>> = {
  ')': '(',
  ']': '[',
  '}': '{',
  '>': '<',
  '»': '«',
};
const UNDRAWN = /[\s\p{C}\p{Default_Ignorable_Code_Point}]/u;
// Under a mark the renderer draws `j` without its dot (U+0237), and the PDF says so. The
// dotless `i` needs nothing: capitals already make it an `I`.
const DOTLESS_J_UNDER_MARK = /\u0237(?=\p{M})/gu;

/**
 * Folds what a PDF may store differently: contextual Arabic forms, ligatures, CSS capitals,
 * dotless letters and letters drawn as a base and a mark.
 */
const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(DOTLESS_J_UNDER_MARK, 'j')
    .normalize('NFKC')
    .toUpperCase()
    .normalize('NFKC');

/** The text without what draws nothing, folded: for finding one string inside another. */
export const compact = (text: string): string =>
  Array.from(fold(text))
    .filter((char) => !UNDRAWN.test(char))
    .join('');

export type CharacterCounts = Map<string, number>;

export function countCharacters(text: string): CharacterCounts {
  const counts: CharacterCounts = new Map();
  for (const raw of fold(text)) {
    if (UNDRAWN.test(raw)) continue;
    const char = MIRRORED[raw] ?? raw;
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  return counts;
}
