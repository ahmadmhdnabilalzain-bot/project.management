import { servedPath } from './api-prefix.js';

/**
 * The `Link` header of a list that has a next page (API conventions §2.2): the path as it is served,
 * with the query that fetches that page. An absent parameter is left out.
 */
export function nextLink(
  path: string,
  query: Readonly<Record<string, string | number | undefined>>,
): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) search.set(name, String(value));
  }
  return `<${servedPath(path)}?${search.toString()}>; rel="next"`;
}
