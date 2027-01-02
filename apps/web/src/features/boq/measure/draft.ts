/**
 * The outline being drawn, kept apart from the screen: the clicks and keys that make it, and when
 * it is enough. Points are page points, as the server takes them.
 */
import type { BoqMeasureKind } from '@pm/contracts';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface PageSize {
  readonly width: number;
  readonly height: number;
}

/** A scale takes two points, for a distance the person knows. */
export type Tool = 'scale' | BoqMeasureKind;

export interface Draft {
  readonly tool: Tool;
  readonly page: number;
  readonly points: readonly Point[];
  /** Where the arrow keys are; a pointer needs none. */
  readonly cursor?: Point | undefined;
}

const MINIMUM: Readonly<Record<Tool, number>> = { scale: 2, length: 2, area: 3, count: 1 };

export const isEnough = (draft: Draft): boolean => draft.points.length >= MINIMUM[draft.tool];

const hundredth = (value: number) => Math.round(value * 100) / 100;

/** The page point of a place given as fractions of the page. */
export const pointAt = (size: PageSize, x: number, y: number): Point => ({
  x: hundredth(Math.min(Math.max(x, 0), 1) * size.width),
  y: hundredth(Math.min(Math.max(y, 0), 1) * size.height),
});

/** A scale has two points and no more: a third click starts them again at the second. */
export function withPoint(draft: Draft, point: Point): Draft {
  const kept = draft.tool === 'scale' ? draft.points.slice(0, 1) : draft.points;
  const last = kept[kept.length - 1];
  // A double click is one corner, not two on one place. Counted things may stand together.
  if (draft.tool !== 'count' && last?.x === point.x && last.y === point.y) return draft;
  return { ...draft, points: [...kept, point] };
}

export const withoutLast = (draft: Draft): Draft => ({
  ...draft,
  points: draft.points.slice(0, -1),
});

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** Share of the longer side an arrow moves; with Shift, further. */
const STEP = 0.0025;
const FAR_STEP = 0.02;

/** The draft after a key, or `undefined` when the key means nothing to it. */
export function afterKey(
  draft: Draft,
  key: string,
  { isFar, centre, size }: { isFar: boolean; centre: Point; size: PageSize },
): Draft | undefined {
  const at = draft.cursor ?? centre;
  const by = ARROWS[key];
  if (by) {
    const step = Math.max(size.width, size.height) * (isFar ? FAR_STEP : STEP);
    const x = (at.x + by[0] * step) / size.width;
    const y = (at.y + by[1] * step) / size.height;
    return { ...draft, cursor: pointAt(size, x, y) };
  }
  if (key === 'Enter' || key === ' ') return { ...withPoint(draft, at), cursor: at };
  if (key === 'Backspace') return withoutLast(draft);
  return undefined;
}
