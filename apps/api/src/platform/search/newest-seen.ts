import { SEARCH_LIMITS } from './limits.js';

/** Ids asked of a register at once: far below the parameters one statement may take. */
const CHUNK = 1_000;

/**
 * The newest records of the candidates that the caller may open. `ids` come newest first and `read`
 * applies the register's rules to a piece of them; the cap counts what it answers, never what it
 * hides.
 */
export async function newestSeen<T extends { readonly updatedAt: Date }>(
  ids: readonly string[],
  read: (ids: readonly string[]) => Promise<readonly T[]>,
  { cap = SEARCH_LIMITS.candidatesPerKind, chunk = CHUNK } = {},
): Promise<readonly T[]> {
  const seen: T[] = [];
  for (let from = 0; from < ids.length && seen.length < cap; from += chunk) {
    const piece = await read(ids.slice(from, from + chunk));
    seen.push(...[...piece].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()));
  }
  return seen.slice(0, cap);
}
