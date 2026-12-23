import { markupDocumentSchema, type MarkupAnnotation } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  arrowHead,
  boundsOf,
  cloudPath,
  fitNote,
  markAt,
  moved,
  placeOf,
  rectBetween,
  sheetSize,
  simplify,
  toRecord,
  type Point,
} from './geometry';

const box = { left: 100, top: 50, width: 800, height: 400 }; // physical-direction-ok: a box on the screen, as the browser measures it
const rect: MarkupAnnotation = {
  page: 1,
  kind: 'rectangle',
  geometry: { rect: [100_000, 100_000, 400_000, 400_000] },
};

describe('a place on the screen', () => {
  it('is kept as whole millionths of the page, from its top left', () => {
    expect(toRecord({ x: 500, y: 150 }, box)).toEqual([500_000, 250_000]);
    expect(toRecord({ x: 101, y: 51 }, box)).toEqual([1_250, 2_500]);
  });

  it('never leaves the page', () => {
    expect(toRecord({ x: 0, y: 900 }, box)).toEqual([0, 1_000_000]);
  });

  it('is the same at any zoom', () => {
    const zoomed = { left: -1_500, top: -750, width: 3_200, height: 1_600 }; // physical-direction-ok: a box on the screen, as the browser measures it
    expect(toRecord({ x: 100, y: 50 }, zoomed)).toEqual(toRecord({ x: 500, y: 250 }, box));
  });
});

describe('the sheet', () => {
  it('has a shorter side of 1000 whichever way it lies', () => {
    expect(sheetSize(2)).toEqual({ width: 2_000, height: 1_000 });
    expect(sheetSize(0.5)).toEqual({ width: 1_000, height: 2_000 });
  });
});

describe('a stroke', () => {
  it('drops the points on a straight line and keeps the corners', () => {
    const points: Point[] = [
      [0, 0],
      [10, 0],
      [20, 0],
      [20, 0],
      [30, 0],
      [30, 30],
    ];
    expect(simplify(points, 1, 100)).toEqual([
      [0, 0],
      [30, 0],
      [30, 30],
    ]);
  });

  it('never holds more points than one stroke may', () => {
    const points: Point[] = Array.from({ length: 6_000 }, (_, i) => [i * 10, (i % 2) * 5_000]);
    expect(simplify(points, 1, 2_000).length).toBeLessThanOrEqual(2_000);
  });
});

describe('a mark', () => {
  it('moves without leaving the page or changing shape', () => {
    expect(moved(rect, 900_000, -900_000)).toMatchObject({
      geometry: { rect: [600_000, 0, 400_000, 400_000] },
    });
    const arrow: MarkupAnnotation = {
      page: 1,
      kind: 'arrow',
      geometry: { from: [0, 0], to: [500_000, 500_000] },
    };
    expect(moved(arrow, -5, 10.4)).toMatchObject({
      geometry: { from: [0, 10], to: [500_000, 500_010] },
    });
    expect(
      markupDocumentSchema.safeParse({ schema: 1, annotations: [moved(rect, 1e9, 1e9)] }),
    ).toMatchObject({ success: true });
  });

  it('is found under the pointer by its line, the last drawn first', () => {
    const size = sheetSize(1);
    const inner: MarkupAnnotation = {
      page: 1,
      kind: 'highlight',
      geometry: { rect: [200_000, 200_000, 100_000, 100_000] },
    };
    expect(markAt([inner, rect], 1, [100, 300], size, 8)).toBe(1);
    expect(markAt([inner, rect], 1, [250, 250], size, 8)).toBe(0);
    expect(markAt([inner, rect], 1, [900, 900], size, 8)).toBeUndefined();
    expect(markAt([inner, rect], 2, [100, 300], size, 8)).toBeUndefined();
  });

  it('has bounds that hold all of it', () => {
    expect(
      boundsOf({
        page: 1,
        kind: 'pen',
        geometry: {
          points: [
            [5, 9],
            [1, 30],
          ],
        },
      }),
    ).toEqual([1, 9, 4, 21]);
    expect(rectBetween([30, 5], [10, 40])).toEqual([10, 5, 20, 35]);
  });

  it('says which ninth of the page it is in', () => {
    expect(placeOf([0, 0])).toBe('topLeft');
    expect(placeOf([500_000, 500_000])).toBe('centre');
    expect(placeOf([1_000_000, 1_000_000])).toBe('bottomRight');
  });
});

describe('the drawn shapes', () => {
  it('a cloud is a closed run of arcs round its rectangle', () => {
    const path = cloudPath([0, 0, 100, 40], 10);
    expect(path.startsWith('M 0 0 A ')).toBe(true);
    expect(path.endsWith(' 0 0 Z')).toBe(true);
    expect(path.match(/A /g)).toHaveLength(5 + 2 + 5 + 2);
  });

  it('an arrow head ends on the point aimed at', () => {
    expect(arrowHead([0, 0], [10, 0], 5).startsWith('10,0 ')).toBe(true);
  });
});

describe('the box of a note', () => {
  // A wide sheet: 1414 by 1000 sheet units, so a line of 16 is 20 units, or 20,000 millionths.
  const aspect = 1.414;

  it('keeps a box that already holds its words', () => {
    expect(fitNote([100_000, 100_000, 200_000, 100_000], 'See detail', aspect)).toEqual([
      100_000, 100_000, 200_000, 100_000,
    ]);
  });

  it('grows downwards until every line is inside', () => {
    const words = 'Move the floor drain 150 mm towards the shower';
    const [x, y, width, height] = fitNote([100_000, 100_000, 110_000, 24_000], words, aspect);
    expect([x, y, width]).toEqual([100_000, 100_000, 110_000]);
    // Three lines of 20 units and the frame.
    expect(height).toBeGreaterThanOrEqual(69_000);
    expect(height).toBeLessThan(100_000);
  });

  it('counts the lines that were typed, and widens a box too narrow for any word', () => {
    const [, , width, height] = fitNote([100_000, 100_000, 5_000, 24_000], 'A\nB\nC\nD', aspect);
    expect(width).toBeGreaterThan(20_000);
    expect(height).toBeGreaterThanOrEqual(89_000);
  });

  it('stays on the page', () => {
    const [x, y, width, height] = fitNote(
      [990_000, 990_000, 10_000, 10_000],
      'A long note '.repeat(20),
      aspect,
    );
    expect(x + width).toBeLessThanOrEqual(1_000_000);
    expect(y + height).toBeLessThanOrEqual(1_000_000);
    expect(Number.isInteger(x + y + width + height)).toBe(true);
  });
});
