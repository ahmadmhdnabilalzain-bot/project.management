import type { SearchSnippetPart } from '@pm/contracts';

/** Words shown before the first match, and in all. */
const LEAD_WORDS = 6;
const SNIPPET_WORDS = 30;
/** Only the start of a very long text is cut into words for a snippet. */
const MAX_WORDS = 5_000;

export function wordsOf(text: string): string[] {
  return text.split(/\s+/u, MAX_WORDS).filter((word) => word !== '');
}

/**
 * A short piece of the text around its first matching word, as parts the screen marks itself: no
 * markup travels, so nothing in a record can become markup. `null` when no word of it matches.
 */
export function snippetOf(text: string, matching: ReadonlySet<string>): SearchSnippetPart[] | null {
  const words = wordsOf(text);
  const first = words.findIndex((word) => matching.has(word));
  if (first < 0) return null;
  const start = Math.max(0, first - LEAD_WORDS);
  const shown = words.slice(start, start + SNIPPET_WORDS);
  const parts: SearchSnippetPart[] = [];
  shown.forEach((word, index) => {
    const match = matching.has(word);
    const gap = index === 0 ? '' : ' ';
    const last = parts.at(-1);
    if (last !== undefined && !last.match && !match) {
      parts[parts.length - 1] = { text: `${last.text}${gap}${word}`, match };
      return;
    }
    if (gap !== '') parts.push({ text: gap, match: false });
    parts.push({ text: word, match });
  });
  if (start > 0) parts.unshift({ text: '… ', match: false });
  if (start + shown.length < words.length) parts.push({ text: ' …', match: false });
  return parts;
}
