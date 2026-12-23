/**
 * Which tools stand in the bar and which go under "more": the bar stays on one row beside the zoom,
 * however narrow the sheet's card is.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { Tool } from './tools';

/** The most used first: these keep their place in the bar longest. */
const KEPT: readonly Tool[] = [
  'pan',
  'pen',
  'cloud',
  'comment',
  'text',
  'arrow',
  'select',
  'rectangle',
  'highlight',
];
const BUTTON = 46;
/** Dividers and the bar's own padding. */
const SPARE = 24;

export interface FittedTools {
  readonly inBar: readonly Tool[];
  readonly underMore: readonly Tool[];
  /** Whether redo and delete stand in the bar too. */
  readonly hasHistory: boolean;
}

/** `width` is what is left for the drawing tools, undo, redo and delete. */
export function fitTools(offered: readonly Tool[], canDraw: boolean, width: number): FittedTools {
  const room = Math.floor((width - SPARE) / BUTTON);
  const history = canDraw ? 3 : 0;
  if (offered.length + history <= room) {
    return { inBar: offered, underMore: [], hasHistory: true };
  }
  const hasHistory = canDraw && room >= 11;
  // One place is taken by "more", and the others by what stays of undo, redo and delete.
  const places = Math.max(2, room - 1 - (hasHistory ? history : canDraw ? 1 : 0));
  const kept = new Set(KEPT.filter((tool) => offered.includes(tool)).slice(0, places));
  return {
    inBar: offered.filter((tool) => kept.has(tool)),
    underMore: offered.filter((tool) => !kept.has(tool)),
    hasHistory,
  };
}

/** The width left in the bar beside the page and zoom controls. */
export function useBarWidth() {
  const mark = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const bar = mark.current?.parentElement?.parentElement;
    if (!bar || typeof ResizeObserver !== 'function') return undefined;
    const measure = () => {
      const beside = bar.querySelector('[data-testid="sheet-toolbar"]');
      const taken = [...(beside?.children ?? [])].reduce(
        (sum, child) => sum + child.getBoundingClientRect().width + 8,
        0,
      );
      const left = bar.clientWidth - taken;
      // Too little left for a usable bar: the tools then have a row of their own.
      if (bar.clientWidth > 0) setWidth(left < SPARE + 5 * BUTTON ? bar.clientWidth : left);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { mark, width };
}
