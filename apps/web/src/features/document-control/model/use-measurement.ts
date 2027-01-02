import { useEffect, useState } from 'react';
import type { Point } from './model-tools';
import type { ModelView } from './model-view';

/** Two places of the model and the dots that show them. A measurement is never stored. */
export function useMeasurement(view: ModelView | undefined) {
  // `undefined` while nobody is measuring.
  const [points, setPoints] = useState<readonly Point[]>();
  useEffect(() => {
    view?.mark(points ?? []);
  }, [view, points]);

  return {
    points,
    toggle: () => {
      setPoints((now) => (now ? undefined : []));
    },
    /** Takes the place under this point of the picture; the third one starts anew. */
    add: (x: number, y: number) => {
      const place = view?.point(x, y);
      if (!place) return;
      setPoints((now) => now && (now.length < 2 ? [...now, place] : [place]));
    },
    /** What was measured no longer fits what is shown. */
    clear: () => {
      setPoints((now) => now && []);
    },
  };
}
