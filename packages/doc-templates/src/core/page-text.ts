/**
 * The text a reader of the page should see, taken from the composed HTML. The renderer compares
 * it with the text of the PDF it produced, so that nothing is lost on the way without a sign.
 */

// The only entities React's static renderer writes.
const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
};

export function pageText(indexHtml: string): string {
  return indexHtml
    .replace(/<head>.*?<\/head>/s, ' ')
    .replace(/<(style|script)\b.*?<\/\1>/gs, ' ')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity] ?? entity);
}
