import { useRouterState } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

/** Long enough for what stands above to arrive; after it the page is the reader's. */
const SETTLE_MS = 4_000;
/** Any of these says that the reader has taken over. */
const READER_ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Coming by a link to `anchor`, the reader lands on the heading, however often they press it:
 * it takes the focus and is brought into view, and stays there while what stands above it is
 * still arriving.
 */
export function useArrival(anchor: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  const hash = useRouterState({ select: (state) => state.location.hash });
  const visit = useRouterState({ select: (state) => state.location.state.__TSR_key });
  useEffect(() => {
    const heading = ref.current;
    if (hash !== anchor || !heading) return;
    heading.focus({ preventScroll: true });
    const show = () => {
      const { top, bottom } = heading.getBoundingClientRect();
      const margin = Number.parseFloat(getComputedStyle(heading).scrollMarginTop) || 0;
      // Already readable where it is, as beside the work on a wide screen: nothing moves.
      if (top < margin || bottom > window.innerHeight) heading.scrollIntoView({ block: 'start' });
    };
    const frame = requestAnimationFrame(show);
    const grown = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(show);
    grown?.observe(document.body);
    const stop = () => {
      cancelAnimationFrame(frame);
      grown?.disconnect();
      clearTimeout(timer);
      for (const act of READER_ACTS) window.removeEventListener(act, stop, true);
    };
    const timer = setTimeout(stop, SETTLE_MS);
    for (const act of READER_ACTS) window.addEventListener(act, stop, true);
    return stop;
  }, [anchor, hash, visit]);
  return ref;
}
