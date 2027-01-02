import type { ModelManifest } from '@pm/contracts';
import { useEffect, useRef, useState } from 'react';
import { partsWithin } from './model-parts';
import type { ModelView } from './model-view';

export type LoadState = 'loading' | 'done' | 'failed' | 'unsupported';

/** Puts a model on a canvas, one part at a time, and takes it down again with the page. */
export function useModelView(
  manifest: ModelManifest,
  fetchPart: (part: number, signal: AbortSignal) => Promise<ArrayBuffer>,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<ModelView>();
  const [state, setState] = useState<LoadState>('loading');
  const [loaded, setLoaded] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    // Asked anew after each wait: the page may have gone meanwhile.
    const isGone = () => stop.signal.aborted;
    let made: ModelView | undefined;
    let watch: ResizeObserver | undefined;
    const run = async () => {
      setState('loading');
      setLoaded(0);
      // Loaded here: three.js is needed by nobody who does not open a model.
      const { createModelView } = await import('./model-view');
      const element = canvas.current;
      if (isGone() || element === null) return;
      try {
        made = createModelView(element);
      } catch {
        setState('unsupported');
        return;
      }
      const drawn = made;
      watch = new ResizeObserver(() => {
        drawn.resize(element.clientWidth, element.clientHeight);
      });
      watch.observe(element);
      setView(drawn);
      for (const part of partsWithin(manifest)) {
        const bytes = await fetchPart(part, stop.signal);
        await drawn.add(part, bytes);
        if (isGone()) return;
        setLoaded((count) => count + 1);
      }
      setState('done');
    };
    run().catch(() => {
      // The page says that a part is missing and offers to try again. The API logs its side.
      if (!isGone()) setState('failed');
    });
    return () => {
      stop.abort();
      watch?.disconnect();
      made?.dispose();
      setView(undefined);
    };
  }, [manifest, fetchPart, attempt]);

  return {
    canvas,
    view,
    state,
    loaded,
    total: partsWithin(manifest).length,
    /** A new canvas for each attempt: a context that was dropped cannot be had again. */
    attempt,
    retry: () => {
      setAttempt((count) => count + 1);
    },
  };
}
