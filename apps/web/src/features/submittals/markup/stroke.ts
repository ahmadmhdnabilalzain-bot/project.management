/** One press of the pointer from down to up, and the mark it makes. */
import { MARKUP_LIMITS, MARKUP_UNIT, type MarkupAnnotation } from '@pm/contracts';
import { rectBetween, sheetSize, simplify, type Point } from './geometry';
import type { Tool } from './tools';

/** A press that moved less than this on the screen is a click. */
export const CLICK_PX = 4;
/** How near the pointer must be to a line to pick it up, on the screen. */
export const REACH_PX = 9;
/** A note made by a click, in sheet units. */
export const NOTE_SIZE = { width: 250, height: 62 } as const;

export interface Stroke {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly tool: Tool;
  readonly start: Point;
  readonly startClient: { readonly x: number; readonly y: number };
  points: Point[];
  current: Point;
  /** With the select tool: the mark being moved. */
  readonly picked?: number;
  hasMoved: boolean;
}

/** How many more points the strokes of a layer may hold. */
export const pointsLeft = (marks: readonly MarkupAnnotation[]): number =>
  marks.reduce<number>(
    (left, mark) => left - (mark.kind === 'pen' ? mark.geometry.points.length : 0),
    MARKUP_LIMITS.layerPoints,
  );

/** A box of `size` sheet units with its corner at a point, kept on the page. */
export function boxAt(at: Point, size: { width: number; height: number }, aspect: number) {
  const page = sheetSize(aspect);
  const width = Math.round((size.width / page.width) * MARKUP_UNIT);
  const height = Math.round((size.height / page.height) * MARKUP_UNIT);
  return [
    Math.min(at[0], MARKUP_UNIT - width),
    Math.min(at[1], MARKUP_UNIT - height),
    width,
    height,
  ] as [number, number, number, number];
}

/** The mark a stroke makes, or nothing when it was too small to be one. */
export function markOf(
  stroke: Stroke,
  page: number,
  tolerance: number,
  most: number = MARKUP_LIMITS.strokePoints,
): MarkupAnnotation | undefined {
  const { tool, start, current } = stroke;
  if (!stroke.hasMoved) return undefined;
  if (tool === 'pen') {
    const points = simplify(
      stroke.points,
      tolerance,
      Math.min(most, MARKUP_LIMITS.strokePoints),
    ).map(([x, y]): [number, number] => [x, y]);
    return points.length < 2 ? undefined : { page, kind: 'pen', geometry: { points } };
  }
  if (tool === 'arrow') {
    if (start[0] === current[0] && start[1] === current[1]) return undefined;
    return {
      page,
      kind: 'arrow',
      geometry: { from: [start[0], start[1]], to: [current[0], current[1]] },
    };
  }
  if (tool === 'highlight' || tool === 'rectangle' || tool === 'cloud') {
    const rect = [...rectBetween(start, current)] as [number, number, number, number];
    if (rect[2] < 1 || rect[3] < 1) return undefined;
    return { page, kind: tool, geometry: { rect } };
  }
  return undefined;
}
