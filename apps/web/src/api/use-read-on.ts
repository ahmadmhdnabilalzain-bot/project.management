import { useEffect } from 'react';

interface Paged {
  readonly data: { readonly pages: readonly unknown[] } | undefined;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly isFetchNextPageError: boolean;
  readonly fetchNextPage: () => unknown;
}

/**
 * For a list the server filters after reading: a page holds only what the reader may still open,
 * so it can be empty while more follow. Asks on until there is something to show or nothing left,
 * and says whether it is doing so.
 */
export function useReadOn(list: Paged, isEmpty: boolean): boolean {
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = list;
  const readsOn = isEmpty && hasNextPage && !isFetchNextPageError;
  // The number of pages is a dependency: a page can arrive before the screen ever shows that it
  // was being fetched, and the next one must still be asked for.
  const pageCount = list.data?.pages.length ?? 0;
  useEffect(() => {
    if (readsOn && !isFetchingNextPage) void fetchNextPage();
  }, [pageCount, readsOn, isFetchingNextPage, fetchNextPage]);
  return readsOn;
}
