import type { WorkItemPosition } from '../../workflow/index.js';

/** One description call's worth, which is far more than a card lists. */
const FIRST_BATCH = 100;
/** Each pass reads twice as much, so a long run of hidden rows costs few passes. */
const LARGEST_BATCH = 3200;

/**
 * Reads page after page until `want` items the caller may see are found or nothing is left, so
 * that rows they may not see never empty a list. An item is taken once, under its `key`.
 */
export async function firstVisible<T>(
  want: number,
  page: (
    after: WorkItemPosition | undefined,
    limit: number,
  ) => Promise<{ readonly items: readonly T[]; readonly next: WorkItemPosition | null }>,
  key: (item: T) => string,
): Promise<readonly T[]> {
  const found = new Map<string, T>();
  let after: WorkItemPosition | undefined;
  let limit = FIRST_BATCH;
  do {
    const { items, next } = await page(after, limit);
    for (const item of items) {
      if (!found.has(key(item))) found.set(key(item), item);
    }
    after = next ?? undefined;
    limit = Math.min(limit * 2, LARGEST_BATCH);
  } while (after !== undefined && found.size < want);
  return [...found.values()].slice(0, want);
}
