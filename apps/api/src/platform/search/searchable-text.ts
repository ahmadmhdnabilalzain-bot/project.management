/** What a part repeats of the one before, so that a phrase at a cut stands whole in one part. */
const OVERLAP = 1_000;

/**
 * A record's text in ordered parts, each short enough to be indexed whole. Nothing is removed or
 * reordered, so a quoted phrase is judged on what was written. Of a text longer than `maxParts`
 * parts the first and the newest are kept.
 */
export function textParts(text: string, size: number, maxParts: number): readonly string[] {
  const parts: string[] = [];
  let from = 0;
  while (text.length - from > size) {
    const space = text.lastIndexOf(' ', from + size);
    const cut = space > from ? space : from + size;
    parts.push(text.slice(from, cut));
    // Back to a word that starts within the overlap, and always further than the last start.
    const back = text.indexOf(' ', Math.max(from + 1, cut - Math.min(OVERLAP, size >> 2)));
    if (back >= 0 && back < cut) from = back + 1;
    else from = space > from ? cut + 1 : cut;
  }
  parts.push(text.slice(from));
  const kept =
    parts.length <= maxParts
      ? parts
      : [...parts.slice(0, 1), ...parts.slice(parts.length - maxParts + 1)];
  // A cut can fall inside a character written as two halves, which the database refuses.
  return kept.map((part) => part.toWellFormed());
}
