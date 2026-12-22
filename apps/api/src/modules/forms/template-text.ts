/**
 * Every string of a template document with the path a refusal names. All of them are checked, not
 * a list of known text properties, so text in a property added later cannot slip past the money
 * guard. The one exception is the definition's own `key`: an identifier with a fixed pattern,
 * random when the server makes it. Call only on a document `parseDraftDocument` accepted: it
 * bounds the depth.
 */
export function templateTexts(document: unknown): Readonly<Record<string, string>> {
  const texts: Record<string, string> = {};
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') texts[path] = value;
    else if (typeof value === 'object' && value !== null) {
      for (const [name, child] of Object.entries(value)) walk(child, `${path}.${name}`);
    }
  };
  walk(document, 'document');
  delete texts['document.key'];
  return texts;
}
