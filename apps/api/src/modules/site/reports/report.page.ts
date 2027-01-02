/**
 * One page of the reports a caller may see. What they may not see is read past, so a page is full
 * while more follows, and the next page starts behind a report that was shown: a cursor never
 * carries anything of another one.
 */
export async function pageOfPermitted<Row>(
  /** The next rows behind `behind`, or the first ones of this request, in the order of the list. */
  fetch: (behind: Row | undefined, count: number) => Promise<readonly Row[]>,
  permitted: (row: Row) => boolean,
  limit: number,
): Promise<{ rows: readonly Row[]; last: Row | undefined }> {
  // One more than the page, to know whether another follows.
  const wanted = limit + 1;
  const found: Row[] = [];
  let batch = await fetch(undefined, wanted);
  for (;;) {
    found.push(...batch.filter(permitted));
    if (found.length >= wanted || batch.length < wanted) break;
    batch = await fetch(batch.at(-1), wanted);
  }
  const rows = found.slice(0, limit);
  return { rows, last: found.length > limit ? rows.at(-1) : undefined };
}
