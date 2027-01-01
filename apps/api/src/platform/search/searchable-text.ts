/**
 * A record's text, short enough to be indexed whole. A long history keeps its first part as it
 * is and, of the rest, each word once: what was said last stays findable. Only a quoted phrase
 * can miss in that rest.
 */
export function searchableText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const space = text.lastIndexOf(' ', Math.floor(limit / 2));
  const cut = space < 0 ? Math.floor(limit / 2) : space;
  const rest = new Set(text.slice(cut).split(/\s+/u));
  // A cut can fall inside a character written as two halves, which the database refuses.
  return `${text.slice(0, cut)} ${[...rest].join(' ')}`.slice(0, limit).toWellFormed();
}
