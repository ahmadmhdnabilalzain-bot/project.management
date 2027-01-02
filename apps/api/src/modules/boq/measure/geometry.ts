/**
 * What a drawing measurement comes to (`docs/design/bill-of-quantities.md` section 6). Points are
 * page points as displayed; a result is metres, square or cubic metres, or a number of things.
 * The server computes every result: a client never sends one.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export type MeasureKind = 'length' | 'area' | 'count';
export type MeasureUnit = 'm' | 'm2' | 'm3' | 'nr';

export type MeasureFault =
  | 'noScale'
  | 'tooFewPoints'
  | 'crossing'
  | 'noArea'
  | 'unitMismatch'
  | 'belowNothing'
  | 'nothingMeasured';

export class MeasureRefused extends Error {
  constructor(readonly fault: MeasureFault) {
    super(`A measurement was refused: ${fault}`);
    this.name = 'MeasureRefused';
  }
}

const MM_PER_PAPER_POINT = 25.4 / 72;
/** Quantities have four decimals; sums are made of whole ten-thousandths. */
const SCALE = 10_000;

/** The point at `index`, which the callers take from the length of the list. */
function pointAt(points: readonly Point[], index: number): Point {
  const point = points[index % points.length];
  if (point === undefined) throw new RangeError('A measurement has no points.');
  return point;
}

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export function mmPerPointFromTwoPoints(a: Point, b: Point, distanceMm: number): number {
  const points = distance(a, b);
  if (points === 0) throw new MeasureRefused('tooFewPoints');
  return distanceMm / points;
}

/** For a printed ratio of 1 to `denominator`. */
export const mmPerPointFromRatio = (denominator: number): number =>
  denominator * MM_PER_PAPER_POINT;

/** Twice the signed area of the triangle: its sign says on which side of `a–b` the point lies. */
const side = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

const within = (a: Point, b: Point, c: Point) =>
  Math.min(a.x, b.x) <= c.x &&
  c.x <= Math.max(a.x, b.x) &&
  Math.min(a.y, b.y) <= c.y &&
  c.y <= Math.max(a.y, b.y);

/** Whether two edges share any point. */
function meet(a: Point, b: Point, c: Point, d: Point): boolean {
  const [s1, s2, s3, s4] = [side(c, d, a), side(c, d, b), side(a, b, c), side(a, b, d)];
  if (s1 * s2 < 0 && s3 * s4 < 0) return true;
  return (
    (s1 === 0 && within(c, d, a)) ||
    (s2 === 0 && within(c, d, b)) ||
    (s3 === 0 && within(a, b, c)) ||
    (s4 === 0 && within(a, b, d))
  );
}

/** Edges that follow each other share their corner, and nothing else. */
function doublesBack(a: Point, corner: Point, c: Point): boolean {
  if (side(a, corner, c) !== 0) return false;
  return (a.x - corner.x) * (c.x - corner.x) + (a.y - corner.y) * (c.y - corner.y) > 0;
}

function assertSimpleOutline(points: readonly Point[]): void {
  const count = points.length;
  const at = (i: number) => pointAt(points, i);
  for (let i = 0; i < count; i += 1) {
    if (distance(at(i), at(i + 1)) === 0) throw new MeasureRefused('crossing');
    if (doublesBack(at(i), at(i + 1), at(i + 2))) {
      // Three points on one line enclose nothing; more of them cross themselves.
      throw new MeasureRefused(count === 3 ? 'noArea' : 'crossing');
    }
    // Every edge that shares no corner with edge i; the last edge adjoins the first.
    for (let j = i + 2; j < count; j += 1) {
      if (i === 0 && j === count - 1) continue;
      if (meet(at(i), at(i + 1), at(j), at(j + 1))) throw new MeasureRefused('crossing');
    }
  }
}

function polygonArea(points: readonly Point[]): number {
  let twice = 0;
  points.forEach((point, i) => {
    const next = pointAt(points, i + 1);
    twice += point.x * next.y - next.x * point.y;
  });
  return Math.abs(twice) / 2;
}

const pathLength = (points: readonly Point[]) =>
  points.slice(1).reduce((sum, point, i) => sum + distance(pointAt(points, i), point), 0);

const fixed = (units: number) => (units / SCALE).toFixed(4);

export interface MeasureInput {
  readonly kind: MeasureKind;
  readonly points: readonly Point[];
  /** Millimetres of the real thing in one page point. A count needs none. */
  readonly mmPerPoint?: number | undefined;
  /** A height for a length, a depth for an area, a number for each counted point. */
  readonly multiplier?: number | undefined;
}

export interface Measured {
  readonly value: string;
  readonly unit: MeasureUnit;
}

const MINIMUM: Readonly<Record<MeasureKind, number>> = { length: 2, area: 3, count: 1 };

export function measure({ kind, points, mmPerPoint, multiplier }: MeasureInput): Measured {
  if (points.length < MINIMUM[kind]) throw new MeasureRefused('tooFewPoints');
  const times = multiplier ?? 1;
  const of = (value: number, unit: MeasureUnit): Measured => {
    const units = Math.round(value * times * SCALE);
    if (units === 0) throw new MeasureRefused('noArea');
    return { value: fixed(units), unit };
  };
  if (kind === 'count') return of(points.length, 'nr');
  if (mmPerPoint === undefined) throw new MeasureRefused('noScale');
  const metresPerPoint = mmPerPoint / 1000;
  if (kind === 'length') {
    return of(pathLength(points) * metresPerPoint, multiplier === undefined ? 'm' : 'm2');
  }
  assertSimpleOutline(points);
  return of(polygonArea(points) * metresPerPoint ** 2, multiplier === undefined ? 'm2' : 'm3');
}

/** The ways a bill writes each unit, without spaces and dots, in lower case. */
const UNITS: Readonly<Record<MeasureUnit, readonly string[]>> = {
  m: ['m', 'lm', 'rm', 'mr', 'mrun', 'م', 'مط'],
  m2: ['m2', 'm²', 'sqm', 'sm', 'م2', 'م²', 'م٢'],
  m3: ['m3', 'm³', 'cum', 'cm3', 'م3', 'م³', 'م٣'],
  nr: ['nr', 'no', 'nos', 'each', 'ea', 'pc', 'pcs', 'عدد'],
};

/** The measured unit a bill's unit stands for, if any. */
export function unitOf(written: string): MeasureUnit | undefined {
  const plain = written.toLowerCase().replace(/[\s.]/g, '');
  return (Object.keys(UNITS) as MeasureUnit[]).find((unit) => UNITS[unit].includes(plain));
}

export interface Carried extends Measured {
  readonly isDeduction: boolean;
}

/** The quantity of an item measured by `parts`, in the item's unit. */
export function totalFor(itemUnit: string, parts: readonly Carried[]): string {
  if (parts.length === 0) throw new MeasureRefused('nothingMeasured');
  const unit = unitOf(itemUnit);
  if (unit === undefined || parts.some((part) => part.unit !== unit)) {
    throw new MeasureRefused('unitMismatch');
  }
  const units = parts.reduce(
    (sum, part) => sum + (part.isDeduction ? -1 : 1) * Math.round(Number(part.value) * SCALE),
    0,
  );
  if (units < 0) throw new MeasureRefused('belowNothing');
  return fixed(units);
}
