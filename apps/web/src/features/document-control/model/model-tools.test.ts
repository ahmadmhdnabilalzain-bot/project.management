import { describe, expect, it } from 'vitest';
import { boundsOf, distanceBetween, nearestWithin, sectionRange } from './model-tools';

const part = (min: [number, number, number], max: [number, number, number]) => ({
  storey: null,
  level: 0,
  triangles: 1,
  elements: 1,
  bytes: 1,
  min,
  max,
});

describe('what a cut and a measurement are worked out from', () => {
  it('takes the box around every part', () => {
    const bounds = boundsOf([part([0, 0, 0], [4, 3, 2]), part([-1, 3, 0], [2, 6.5, 5])]);

    expect(bounds).toEqual({ min: [-1, 0, 0], max: [4, 6.5, 5] });
  });

  it('runs a cut from one side of the model to the other, and starts by cutting nothing', () => {
    const bounds = { min: [-1, 0, 2] as const, max: [4, 6.5, 2] as const };

    expect(sectionRange(bounds, 'y')).toEqual({ from: 0, to: 6.5 });
    // A flat model still has a slider that can be moved to its one value.
    expect(sectionRange(bounds, 'z')).toEqual({ from: 2, to: 2 });
  });

  it('measures in the units of the model, which are metres', () => {
    expect(distanceBetween([0, 0, 0], [3, 4, 12])).toBe(13);
  });

  it('snaps to the corner nearest the press, only when it is within reach', () => {
    const corners = [
      { point: [0, 0, 0] as const, x: 100, y: 100 },
      { point: [1, 0, 0] as const, x: 130, y: 100 },
    ];

    expect(nearestWithin(corners, { x: 124, y: 100 }, 20)).toEqual([1, 0, 0]);
    expect(nearestWithin(corners, { x: 115, y: 140 }, 20)).toBeUndefined();
  });
});
