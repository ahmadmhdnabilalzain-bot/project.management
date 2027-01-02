/**
 * The geometry behind a section and a measurement. No drawing code, so it is tested without a
 * graphics card. Lengths are those of the converted model: metres, with y up.
 */
import type { ModelManifest } from '@pm/contracts';

export type Point = readonly [number, number, number];
export type Axis = 'x' | 'y' | 'z';

export const AXIS_INDEX: Readonly<Record<Axis, 0 | 1 | 2>> = { x: 0, y: 1, z: 2 };

/** A cut across one axis: what lies beyond `value` along it is not drawn. */
export interface Cut {
  readonly axis: Axis;
  readonly value: number;
}

export interface Bounds {
  readonly min: Point;
  readonly max: Point;
}

/** The box around every part, from the manifest: it is known before any part has arrived. */
export function boundsOf(parts: ModelManifest['parts']): Bounds {
  const edge = (side: 'min' | 'max', pick: (...values: number[]) => number): Point => {
    const of = (axis: 0 | 1 | 2) => pick(...parts.map((part) => part[side][axis]));
    return [of(0), of(1), of(2)];
  };
  return { min: edge('min', Math.min), max: edge('max', Math.max) };
}

export function sectionRange({ min, max }: Bounds, axis: Axis) {
  return { from: min[AXIS_INDEX[axis]], to: max[AXIS_INDEX[axis]] };
}

export function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** A corner of the model and where it is on the picture, in pixels. */
export interface ScreenCorner {
  readonly point: Point;
  readonly x: number;
  readonly y: number;
}

export function nearestWithin(
  corners: readonly ScreenCorner[],
  press: { readonly x: number; readonly y: number },
  reach: number,
): Point | undefined {
  let best: Point | undefined;
  let closest = reach;
  for (const { point, x, y } of corners) {
    const away = Math.hypot(x - press.x, y - press.y);
    if (away <= closest) {
      best = point;
      closest = away;
    }
  }
  return best;
}
