import { describe, expect, it } from 'vitest';
import { emptyBand } from './empty-band.js';

const PAGE = { width: 1000, height: 700 };
const block = { width: 300, height: 50 };
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('the place of a print mark', () => {
  it('is along the bottom when nothing is drawn there', () => {
    expect(emptyBand(PAGE, block, [at(20, 100, 960, 500)])).toEqual({ x: 12, y: 12 });
  });

  it('slides past a title block to the next free place on the bottom edge', () => {
    const found = emptyBand(PAGE, block, [at(0, 0, 400, 60)]);

    expect(found).toEqual({ x: 401, y: 12 });
  });

  it('takes the top edge when the bottom is full', () => {
    expect(emptyBand(PAGE, block, [at(0, 0, 1000, 80)])).toEqual({ x: 12, y: 638 });
  });

  it('is nowhere when a drawing fills both edges, or when it is wider than the sheet', () => {
    expect(emptyBand(PAGE, block, [at(0, 0, 1000, 700)])).toBeUndefined();
    expect(emptyBand({ width: 200, height: 700 }, block, [])).toBeUndefined();
  });

  it('never overlaps a box it was told of', () => {
    const boxes = [at(0, 0, 100, 30), at(320, 20, 10, 10), at(650, 40, 100, 100)];

    const found = emptyBand(PAGE, block, boxes);

    if (found === undefined) throw new Error('no place was found');
    for (const box of boxes) {
      const overlaps =
        found.x < box.x + box.width &&
        box.x < found.x + block.width &&
        found.y < box.y + box.height &&
        box.y < found.y + block.height;
      expect(overlaps).toBe(false);
    }
  });
});
