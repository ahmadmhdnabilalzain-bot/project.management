/** Places on a sheet as a pin keeps them: fractions of the page as displayed, from its top left. */
import type { SheetPlace } from '../sheet-layer';

/** How far an arrow key moves a pin, as a share of the page; with Shift, further. */
const NUDGE = 0.0025;
const FAR_NUDGE = 0.02;
/** The places are sent as typed here, not with the tail of a binary sum. */
const PRECISION = 1_000_000;

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const within = (value: number): number =>
  Math.round(Math.min(1, Math.max(0, value)) * PRECISION) / PRECISION;

/** The place an arrow key leads to; undefined when the key is not an arrow. */
export function nudged(from: SheetPlace, key: string, isFar: boolean): SheetPlace | undefined {
  const by = ARROWS[key];
  if (!by) return undefined;
  const step = isFar ? FAR_NUDGE : NUDGE;
  return { page: from.page, x: within(from.x + by[0] * step), y: within(from.y + by[1] * step) };
}

/** Where on the page a pointer is; undefined while the page has no size. */
export function placeUnder(
  box: DOMRect,
  pointer: { readonly clientX: number; readonly clientY: number },
  page: number,
): SheetPlace | undefined {
  if (box.width <= 0 || box.height <= 0) return undefined;
  return {
    page,
    x: within((pointer.clientX - box.left) / box.width),
    y: within((pointer.clientY - box.top) / box.height),
  };
}
