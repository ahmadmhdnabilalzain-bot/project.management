/** A page may be empty while later ones are not; this many empty ones are passed over. */
const EMPTY_PAGES = 10;

export interface Page {
  readonly data: readonly unknown[];
  readonly page: { readonly nextCursor: string | null };
}

/**
 * The first `wanted` pages of a list as one, so that "load more" keeps what was read and the copy
 * kept for a site without a signal holds the same. The list is complete only when `nextCursor` is
 * null. The path must already carry a query.
 */
export async function followPages<P extends Page>(
  ask: (path: string) => Promise<P>,
  path: string,
  wanted: number,
): Promise<P> {
  let last = await ask(path);
  const data = [...last.data];
  let filled = data.length > 0 ? 1 : 0;
  let asked = 1;
  while (last.page.nextCursor !== null && filled < wanted && asked < wanted + EMPTY_PAGES) {
    last = await ask(`${path}&cursor=${encodeURIComponent(last.page.nextCursor)}`);
    asked += 1;
    data.push(...last.data);
    if (last.data.length > 0) filled += 1;
  }
  return { ...last, data };
}
