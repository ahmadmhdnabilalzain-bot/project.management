import { SEARCH_LIMITS } from './limits.js';
import type { SearchCandidates, SearchRecord } from './search-source.js';
import type { RankedRecord } from './search-sql.js';

/** The id settles records changed at the same moment, so that the answer is the same each time. */
const newestFirst = (a: RankedRecord, b: RankedRecord) =>
  b.record.updatedAt.getTime() - a.record.updatedAt.getTime() ||
  a.record.id.localeCompare(b.record.id);

/**
 * The matches of one kind: the `cap` most recently changed of the records the caller reads that
 * answer the whole query, best first. The cap counts what matched, never what the prefilter or the
 * caller's rights dropped, so candidates are read until it is full or none are left. A piece is as
 * large as the cap: when every candidate matches, one piece is all that is read. No more than
 * `bound` candidates are read in all, the newest ones.
 */
export async function matchRecords(
  { ids, read }: SearchCandidates,
  rank: (records: readonly SearchRecord[]) => Promise<readonly RankedRecord[]>,
  { cap = SEARCH_LIMITS.candidatesPerKind, bound = SEARCH_LIMITS.candidatesReadPerKind } = {},
): Promise<RankedRecord[]> {
  const matched: RankedRecord[] = [];
  const last = Math.min(ids.length, bound);
  for (let from = 0; from < last && matched.length < cap; from += cap) {
    matched.push(...(await rank(await read(ids.slice(from, Math.min(from + cap, last))))));
  }
  return matched
    .sort(newestFirst)
    .slice(0, cap)
    .sort((a, b) => b.rank - a.rank || newestFirst(a, b));
}
