import { describe, expect, it } from 'vitest';
import {
  displayedSize,
  type Matrix,
  placementMatrix,
  rotationOf,
  visibleBox,
} from './placement.js';

const box = { x: 100, y: 50, width: 800, height: 600 };
const apply = ([a, b, c, d, e, f]: Matrix, [u, v]: [number, number]): [number, number] => [
  a * u + c * v + e,
  b * u + d * v + f,
];

describe('placing an overlay on a source page', () => {
  it.each([
    // The overlay's top-left corner lands on the displayed top-left corner of the page.
    [0, { width: 800, height: 600 }, [100, 650]],
    [90, { width: 600, height: 800 }, [100, 50]],
    [180, { width: 800, height: 600 }, [900, 50]],
    [270, { width: 600, height: 800 }, [900, 650]],
  ] as const)('at %i degrees', (rotation, shown, topLeft) => {
    expect(displayedSize(box, rotation)).toEqual(shown);
    const matrix = placementMatrix(box, rotation, shown);
    expect(apply(matrix, [0, shown.height])).toEqual(topLeft);
  });

  it('scales an overlay of another size onto the whole page', () => {
    const matrix = placementMatrix(box, 0, { width: 400, height: 300 });
    expect(apply(matrix, [400, 300])).toEqual([900, 650]);
    expect(apply(matrix, [0, 0])).toEqual([100, 50]);
  });

  it.each([
    [0, 0],
    [450, 90],
    [-90, 270],
    [720, 0],
  ])('reads %i degrees as %i', (angle, rotation) => {
    expect(rotationOf(angle)).toBe(rotation);
  });

  it('refuses a rotation that is not a right angle', () => {
    expect(() => rotationOf(45)).toThrow(RangeError);
  });

  it('shows only the part of the crop box that is on the sheet', () => {
    const media = { x: 0, y: 0, width: 500, height: 400 };
    expect(visibleBox(media, { x: -10, y: 100, width: 600, height: 100 })).toEqual({
      x: 0,
      y: 100,
      width: 500,
      height: 100,
    });
    expect(() => visibleBox(media, { x: 600, y: 0, width: 10, height: 10 })).toThrow(RangeError);
  });
});
