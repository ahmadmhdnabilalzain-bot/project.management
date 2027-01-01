/**
 * Where a mark is. The record keeps fractions of the page as displayed, in whole millionths; the
 * screen draws in "sheet units", in which the shorter side of the page is 1000, so that line
 * widths and letter heights follow the paper and not the zoom.
 */
import { MARKUP_DRAWING, MARKUP_UNIT, type MarkupAnnotation } from '@pm/contracts';

export type Point = readonly [number, number];
export type Rect = readonly [number, number, number, number];

export interface SheetSize {
  readonly width: number;
  readonly height: number;
}

const SHORT_SIDE = MARKUP_DRAWING.shortSide;

/** The page in sheet units; `aspect` is its width over its height. */
export function sheetSize(aspect: number): SheetSize {
  return aspect >= 1
    ? { width: SHORT_SIDE * aspect, height: SHORT_SIDE }
    : { width: SHORT_SIDE, height: SHORT_SIDE / aspect };
}

const clamp = (value: number, min = 0, max = MARKUP_UNIT) => Math.min(max, Math.max(min, value));

/** A place on the screen as the record's fractions: always a whole number inside the page. */
export function toRecord(
  client: { readonly x: number; readonly y: number },
  box: {
    readonly left: number; // physical-direction-ok: a box on the screen, as the browser measures it
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): Point {
  return [
    clamp(Math.round(((client.x - box.left) / box.width) * MARKUP_UNIT)),
    clamp(Math.round(((client.y - box.top) / box.height) * MARKUP_UNIT)),
  ];
}

export const toSheet = ([x, y]: Point, size: SheetSize): Point => [
  (x / MARKUP_UNIT) * size.width,
  (y / MARKUP_UNIT) * size.height,
];

export function rectToSheet([x, y, width, height]: Rect, size: SheetSize): Rect {
  const [left, top] = toSheet([x, y], size);
  const [across, down] = toSheet([width, height], size);
  return [left, top, across, down];
}

/** The rectangle between two corners, given in any order. */
export function rectBetween(a: Point, b: Point): Rect {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
}

/** An item that the caller knows is there. */
function item<T>(list: readonly T[], index: number): T {
  const found = list[index];
  if (found === undefined) throw new RangeError(`No item ${String(index)}.`);
  return found;
}

/** Distance from a point to a line segment. */
function fromSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length, 0, 1);
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * A stroke with the points that add nothing left out (Ramer, Douglas and Peucker), and no more of
 * them than one stroke may hold.
 */
export function simplify(points: readonly Point[], tolerance: number, most: number): Point[] {
  const distinct = points.filter((point, i) => {
    const before = points[i - 1];
    return before?.[0] !== point[0] || before[1] !== point[1];
  });
  return withoutStraight(evenly(distinct, most), tolerance);
}

/** No more than `most` of them, spread along the stroke, its two ends kept. */
function evenly(points: readonly Point[], most: number): Point[] {
  if (points.length <= most) return [...points];
  const step = (points.length - 1) / (most - 1);
  return Array.from({ length: most }, (_, i) => item(points, Math.round(i * step)));
}

function withoutStraight(distinct: Point[], tolerance: number): Point[] {
  if (distinct.length <= 2) return distinct;
  const keep = new Array<boolean>(distinct.length).fill(false);
  keep[0] = true;
  keep[distinct.length - 1] = true;
  const spans: [number, number][] = [[0, distinct.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [first, last] = span;
    let farthest = 0;
    let at = -1;
    for (let i = first + 1; i < last; i += 1) {
      const distance = fromSegment(item(distinct, i), item(distinct, first), item(distinct, last));
      if (distance > farthest) {
        farthest = distance;
        at = i;
      }
    }
    if (farthest > tolerance) {
      keep[at] = true;
      spans.push([first, at], [at, last]);
    }
  }
  return distinct.filter((_, i) => keep[i]);
}

/** The points that say where a mark is. */
function pointsOf(mark: MarkupAnnotation): Point[] {
  switch (mark.kind) {
    case 'pen':
      return mark.geometry.points;
    case 'arrow':
      return [mark.geometry.from, mark.geometry.to];
    default: {
      const [x, y, width, height] = mark.geometry.rect;
      const corners: Point[] = [
        [x, y],
        [x + width, y + height],
      ];
      return mark.kind === 'callout' ? [...corners, mark.geometry.target] : corners;
    }
  }
}

export function boundsOf(mark: MarkupAnnotation): Rect {
  const points = pointsOf(mark);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}

/** The mark moved by whole millionths, stopped at the edges of the page without changing shape. */
export function moved(mark: MarkupAnnotation, dx: number, dy: number): MarkupAnnotation {
  const [left, top, width, height] = boundsOf(mark);
  const x = clamp(Math.round(dx), -left, MARKUP_UNIT - left - width);
  const y = clamp(Math.round(dy), -top, MARKUP_UNIT - top - height);
  const by = ([px, py]: Point): [number, number] => [px + x, py + y];
  const shift = ([px, py, w, h]: Rect): [number, number, number, number] => [px + x, py + y, w, h];
  switch (mark.kind) {
    case 'pen':
      return { ...mark, geometry: { points: mark.geometry.points.map(by) } };
    case 'arrow':
      return { ...mark, geometry: { from: by(mark.geometry.from), to: by(mark.geometry.to) } };
    case 'callout':
      return {
        ...mark,
        geometry: { rect: shift(mark.geometry.rect), target: by(mark.geometry.target) },
      };
    default:
      return { ...mark, geometry: { rect: shift(mark.geometry.rect) } };
  }
}

/** Whether a point, in sheet units, is on the mark: within `reach` of its line, or inside its box. */
export function isOn(mark: MarkupAnnotation, at: Point, size: SheetSize, reach: number): boolean {
  if (mark.kind === 'pen' || mark.kind === 'arrow') {
    const line = pointsOf(mark).map((point) => toSheet(point, size));
    return line.some((point, i) => i > 0 && fromSegment(at, item(line, i - 1), point) <= reach);
  }
  const [x, y, width, height] = rectToSheet(mark.geometry.rect, size);
  const isInside =
    at[0] >= x - reach &&
    at[0] <= x + width + reach &&
    at[1] >= y - reach &&
    at[1] <= y + height + reach;
  // An outline is picked up by its line, so that what lies inside it can still be picked up.
  if (mark.kind !== 'rectangle' && mark.kind !== 'cloud') return isInside;
  const isDeepInside =
    at[0] > x + reach &&
    at[0] < x + width - reach &&
    at[1] > y + reach &&
    at[1] < y + height - reach;
  return isInside && !isDeepInside;
}

/** The mark under a point: the last drawn lies on top. */
export function markAt(
  marks: readonly MarkupAnnotation[],
  page: number,
  at: Point,
  size: SheetSize,
  reach: number,
): number | undefined {
  for (let i = marks.length - 1; i >= 0; i -= 1) {
    const mark = item(marks, i);
    if (mark.page === page && isOn(mark, at, size, reach)) return i;
  }
  return undefined;
}

/** A revision cloud round a rectangle: arcs of about `radius` that bulge outwards, clockwise. */
export function cloudPath([x, y, width, height]: Rect, radius: number): string {
  const corners: Point[] = [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
  const n = (value: number) => String(Math.round(value * 100) / 100);
  let path = `M ${n(x)} ${n(y)}`;
  corners.forEach((from, side) => {
    const to = item(corners, (side + 1) % 4);
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const arcs = Math.max(1, Math.round(length / (radius * 2)));
    for (let i = 1; i <= arcs; i += 1) {
      const px = from[0] + ((to[0] - from[0]) * i) / arcs;
      const py = from[1] + ((to[1] - from[1]) * i) / arcs;
      const r = n((length / arcs) * 0.55);
      path += ` A ${r} ${r} 0 0 1 ${n(px)} ${n(py)}`;
    }
  });
  return `${path} Z`;
}

/** The head of an arrow, as a filled triangle at its end. */
export function arrowHead(from: Point, to: Point, length: number): string {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const corner = (turn: number) =>
    `${String(to[0] - length * Math.cos(angle + turn))},${String(to[1] - length * Math.sin(angle + turn))}`;
  return `${String(to[0])},${String(to[1])} ${corner(0.42)} ${corner(-0.42)}`;
}

export type Place =
  | 'topLeft'
  | 'top'
  | 'topRight'
  | 'left'
  | 'centre'
  | 'right'
  | 'bottomLeft'
  | 'bottom'
  | 'bottomRight';

/** Which ninth of the page a mark is in, for those who cannot see it. */
export function placeOf([x, y]: Point): Place {
  const third = (value: number) => Math.min(2, Math.floor((value / MARKUP_UNIT) * 3));
  const places: readonly Place[] = [
    'topLeft',
    'top',
    'topRight',
    'left',
    'centre',
    'right',
    'bottomLeft',
    'bottom',
    'bottomRight',
  ];
  return places[third(y) * 3 + third(x)] ?? 'centre';
}

export function centreOf(mark: MarkupAnnotation): Point {
  const [x, y, width, height] = boundsOf(mark);
  return [Math.round(x + width / 2), Math.round(y + height / 2)];
}

/** Wider than the average letter of the fonts, so that a guess never makes a box too small. */
const LETTER = 0.6;
const LEAST_LETTERS = 4;

/** The lines the words take when `across` letters fit on one, long words broken. */
function linesOf(text: string, across: number): number {
  return text.split('\n').reduce((lines, paragraph) => {
    let used = 0;
    let count = 1;
    for (const word of paragraph.split(' ')) {
      if (used > 0 && used + 1 + word.length > across) {
        count += 1;
        used = 0;
      }
      used += (used > 0 ? 1 : 0) + word.length;
      count += Math.floor(Math.max(used - 1, 0) / across);
      used = used > across ? ((used - 1) % across) + 1 : used;
    }
    return lines + count;
  }, 0);
}

/**
 * The box of a note, grown until its words are inside: what is cut off on the screen would be cut
 * off on the printed copy too. It only grows, and moves back where growing would leave the page.
 */
export function fitNote([x, y, width, height]: Rect, text: string, aspect: number): Rect {
  const sheet = sheetSize(aspect);
  const { size, lineHeight, paddingX, paddingY, border } = MARKUP_DRAWING.text;
  const frame = { x: 2 * (paddingX + border), y: 2 * (paddingY + border) };
  const units = (value: number, side: number) => Math.ceil((value / side) * MARKUP_UNIT);
  const wide = clamp(Math.max(width, units(frame.x + LEAST_LETTERS * size * LETTER, sheet.width)));
  const across = Math.floor(((wide / MARKUP_UNIT) * sheet.width - frame.x) / (size * LETTER));
  const lines = linesOf(text, Math.max(across, 1));
  const tall = clamp(Math.max(height, units(frame.y + lines * size * lineHeight, sheet.height)));
  return [Math.min(x, MARKUP_UNIT - wide), Math.min(y, MARKUP_UNIT - tall), wide, tall];
}
