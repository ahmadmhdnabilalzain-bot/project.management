/**
 * How large a sheet is shown, as a multiple of "fit the width". The size on screen changes at once
 * and keeps a chosen point still; the page is drawn again when the zooming rests.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** A wheel or a pinch changes the size at once, and the page is drawn again when it rests. */
export const ZOOM_REST_MS = 160;

interface Client {
  readonly x: number;
  readonly y: number;
}

interface Zoomed {
  /** The width of the page at "fit". */
  readonly width: number;
  readonly largest: number;
  readonly onZoom: () => void;
}

export function useSheetZoom({ width, largest, onZoom }: Zoomed) {
  /** The scrolling frame, the page drawn in it, and the sharper part over that. */
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const detail = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(1);
  // What the page is drawn at; behind `scale` while a wheel or pinch is still moving.
  const [drawScale, setDrawScale] = useState(1);
  /** The point of the page to hold still while the size changes. */
  const anchor = useRef<{ fx: number; fy: number; x: number; y: number }>(undefined);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scaleNow = useRef(scale);
  const told = useRef(onZoom);
  useEffect(() => {
    told.current = onZoom;
  });
  useEffect(
    () => () => {
      clearTimeout(rest.current);
    },
    [],
  );

  useLayoutEffect(() => {
    scaleNow.current = scale;
    const held = anchor.current;
    const scroller = frame.current;
    const element = canvas.current;
    anchor.current = undefined;
    if (!held || !scroller || !element) return;
    // The drawn picture is stretched at once; the drawing that replaces it follows.
    element.style.width = `${String(width * scale)}px`;
    if (detail.current) detail.current.hidden = true;
    const after = element.getBoundingClientRect();
    scroller.scrollLeft += after.left + held.fx * after.width - held.x;
    scroller.scrollTop += after.top + held.fy * after.height - held.y;
  }, [scale, width]);

  const hold = (client: Client) => {
    const box = canvas.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    anchor.current = {
      fx: (client.x - box.left) / box.width,
      fy: (client.y - box.top) / box.height,
      ...client,
    };
  };

  /** From a wheel or a pinch: the point under the pointer stays under it. */
  const zoomAt = (next: number, client: Client) => {
    const to = Math.min(largest, Math.max(1, next));
    if (to === scaleNow.current) return;
    hold(client);
    scaleNow.current = to;
    setScale(to);
    told.current();
    clearTimeout(rest.current);
    rest.current = setTimeout(() => {
      setDrawScale(to);
    }, ZOOM_REST_MS);
  };

  /** From a button or a key: the middle of the view stays where it is. */
  const zoomTo = (next: number) => {
    clearTimeout(rest.current);
    const view = frame.current?.getBoundingClientRect();
    if (view && next !== scale) {
      hold({ x: view.left + view.width / 2, y: view.top + view.height / 2 });
    }
    setScale(next);
    setDrawScale(next);
    told.current();
  };

  /** Scrolls so that a place of the page, as fractions, is in the middle of the frame. */
  const bringIntoView = (x: number, y: number) => {
    const scroller = frame.current;
    const element = canvas.current;
    if (!scroller || !element) return;
    const box = element.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    scroller.scrollLeft += box.left + x * box.width - view.left - view.width / 2;
    scroller.scrollTop += box.top + y * box.height - view.top - view.height / 2;
  };

  /** The middle of what is in view, as fractions of the page. */
  const centre = (): { x: number; y: number } => {
    const view = frame.current?.getBoundingClientRect();
    const box = canvas.current?.getBoundingClientRect();
    if (!view || !box) return { x: 0.5, y: 0.5 };
    const within = (from: number, to: number, start: number, size: number) => {
      const middle = (Math.max(from, start) + Math.min(to, start + size)) / 2;
      return size > 0 ? Math.min(1, Math.max(0, (middle - start) / size)) : 0.5;
    };
    return {
      x: within(view.left, view.right, box.left, box.width),
      y: within(view.top, view.bottom, box.top, box.height),
    };
  };

  const scaled = { scale, drawScale, scaleNow, zoomAt, zoomTo };
  return { frame, canvas, detail, bringIntoView, centre, ...scaled };
}
