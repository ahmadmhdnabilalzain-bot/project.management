/** A stored part of a page: what a search reads of it at once. */
export const PIECE_CHARS = 4_000;

/** `text` in parts of at most `max` characters, cut at a space where there is one. */
export function piecesOf(text: string, max: number = PIECE_CHARS): readonly string[] {
  const pieces: string[] = [];
  let from = 0;
  while (from < text.length) {
    let to = Math.min(text.length, from + max);
    if (to < text.length) {
      const space = text.lastIndexOf(' ', to);
      if (space > from) to = space;
      // A character of two units stays together.
      else if (!text.slice(from, to).isWellFormed()) to -= 1;
    }
    pieces.push(text.slice(from, to));
    from = text[to] === ' ' ? to + 1 : to;
  }
  return pieces;
}
