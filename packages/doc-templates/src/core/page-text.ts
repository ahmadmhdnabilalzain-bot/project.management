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

const NOT_DRAWN = new Set(['head', 'style', 'script']);
// React puts this between two adjacent texts, which the page draws as one.
const TEXT_JOIN = '<!-- -->';

/**
 * One pass over the markup. No pattern that may rescan the rest of the input: the input holds
 * people's text, and the time taken must grow with its length, not its square.
 */
function withoutTags(html: string): string {
  const out: string[] = [];
  const unclosed = new Set<string>();
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    const close = open === -1 ? -1 : html.indexOf('>', open);
    if (close === -1) {
      out.push(html.slice(at));
      break;
    }
    out.push(html.slice(at, open));
    at = close + 1;
    if (html.startsWith(TEXT_JOIN, open)) continue;
    out.push(' ');
    const name = /^[a-z]+/.exec(html.slice(open + 1, open + 8))?.[0] ?? '';
    if (!NOT_DRAWN.has(name) || unclosed.has(name)) continue;
    const end = html.indexOf(`</${name}>`, at);
    if (end === -1) unclosed.add(name);
    else at = end + name.length + 3;
  }
  return out.join('');
}

export function pageText(indexHtml: string): string {
  return withoutTags(indexHtml).replace(
    /&(?:amp|lt|gt|quot|#x27);/g,
    (entity) => ENTITIES[entity] ?? entity,
  );
}

/** The text of each table header. The renderer prints it again on every page the table reaches. */
export function tableHeaderTexts(indexHtml: string): string[] {
  // Split, not matched: the pieces after the first each start inside a header.
  return indexHtml
    .split('<thead>')
    .slice(1)
    .map((rest) => pageText(rest.slice(0, rest.indexOf('</thead>'))));
}
