import { SEARCH_KINDS, SEARCH_QUERY_MAX, type SearchKind } from '@pm/contracts';

/** What the address of the page says: the words, and one kind of record or all of them. */
export interface SearchView {
  readonly q?: string | undefined;
  readonly kind?: SearchKind | undefined;
}

export function readView(search: Readonly<Record<string, unknown>>): SearchView {
  // The router reads `?q=42` as a number: those are words too.
  const words = search['q'];
  const raw = typeof words === 'number' ? String(words) : words;
  const q = typeof raw === 'string' ? raw.trim().slice(0, SEARCH_QUERY_MAX) : '';
  const kind = SEARCH_KINDS.find((one) => one === search['kind']);
  return { ...(q === '' ? {} : { q }), ...(kind ? { kind } : {}) };
}
