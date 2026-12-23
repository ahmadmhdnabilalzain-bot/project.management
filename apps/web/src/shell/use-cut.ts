import { useCallback, useState } from 'react';

/** Whether a one-line text is wider than the room it has, as its ref and the answer. */
export function useCut(text: string | undefined) {
  const [isCut, setCut] = useState(false);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element || typeof ResizeObserver === 'undefined') return undefined;
      const measure = () => {
        setCut(element.scrollWidth > element.clientWidth);
      };
      const watched = new ResizeObserver(measure);
      watched.observe(element);
      measure();
      return () => {
        watched.disconnect();
      };
    },
    // A new text is measured again, though the box may keep its size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [text],
  );
  return [ref, isCut] as const;
}
