import { useEffect, useRef, type RefObject } from 'react';

/**
 * For a "show more" button that goes away with the last page: the focus it held moves to the first
 * of what came, so that a keyboard reader goes on where they were. While the button stays, the
 * focus stays on it. Mark each row of the container with `data-row={id}`.
 *
 * Returns what to call when the person asks for more.
 */
export function useFocusAfterMore(
  containerRef: RefObject<HTMLElement | null>,
  ids: readonly string[],
  hasMore: boolean,
): () => void {
  const shownBefore = useRef<number | undefined>(undefined);
  const count = ids.length;

  useEffect(() => {
    const before = shownBefore.current;
    const first = before === undefined ? undefined : ids[before];
    if (first === undefined) return;
    shownBefore.current = undefined;
    if (hasMore) return;
    const row = containerRef.current?.querySelector<HTMLElement>(`[data-row="${first}"]`);
    (row?.querySelector<HTMLElement>('a, button') ?? row)?.focus();
  }, [containerRef, ids, hasMore]);

  return () => {
    shownBefore.current = count;
  };
}
