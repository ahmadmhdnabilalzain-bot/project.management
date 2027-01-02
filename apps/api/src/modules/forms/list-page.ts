/** `rows` were read with one more than `limit`, which is how a next page is known to exist. */
export function listPage<R extends { key: string }, T>(
  rows: readonly R[],
  limit: number,
  toItem: (row: R) => T,
): { data: T[]; page: { limit: number; nextCursor: string | null } } {
  const shown = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? (shown.at(-1)?.key ?? null) : null;
  return { data: shown.map(toItem), page: { limit, nextCursor } };
}
