import type { ModelManifest } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { elementAt, partsWithin, storeysOf, fitDistance, matching } from './model-parts';

const part = (storey: string | null, level: number, triangles: number) => ({
  storey,
  level,
  triangles,
  elements: 1,
  bytes: 100,
  min: [0, 0, 0] as [number, number, number],
  max: [1, 1, 1] as [number, number, number],
});
const manifest: ModelManifest = {
  version: 1,
  offset: [0, 0, 0],
  elements: 4,
  triangles: 100,
  parts: [part('Ground', 0, 40), part('Ground', 0, 30), part('Roof', 3, 20), part(null, 0, 10)],
};

describe('the parts of a model', () => {
  it('lists each storey once, with all its parts', () => {
    expect(storeysOf(manifest)).toEqual([
      { name: 'Ground', level: 0, parts: [0, 1] },
      { name: 'Roof', level: 3, parts: [2] },
      { name: null, level: 0, parts: [3] },
    ]);
  });

  it('stops before the part that passes the limit', () => {
    expect(partsWithin(manifest, 90)).toEqual([0, 1, 2]);
    expect(partsWithin(manifest, 1000)).toEqual([0, 1, 2, 3]);
  });

  it('fetches the first part even when it alone is past the limit', () => {
    expect(partsWithin(manifest, 5)).toEqual([0]);
  });

  it('reads an element, and nothing from a row that is not one', () => {
    const rows = [['2O2Fr$t4X7Zf8NOew3FLOH', 'IfcWall', 'Wall', null], ['x'], 'y'];

    expect(elementAt(rows, 0)).toEqual({
      globalId: '2O2Fr$t4X7Zf8NOew3FLOH',
      ifcClass: 'IfcWall',
      name: 'Wall',
      tag: null,
    });
    for (const index of [1, 2, 3]) expect(elementAt(rows, index)).toBeUndefined();
  });
});

describe('how far the camera stands', () => {
  it('steps back where the picture is narrower than it is tall', () => {
    const wide = fitDistance(10, 45, 2);

    expect(wide).toBeCloseTo(10 / Math.sin(Math.PI / 8));
    expect(fitDistance(10, 45, 0.5)).toBeGreaterThan(wide * 1.5);
  });
});

describe('the list of elements', () => {
  const wall = (index: number) => ({
    globalId: String(index),
    ifcClass: 'IfcWall',
    name: `Wall ${String(index)}`,
    tag: null,
  });

  it('is cut where it is long, and says how many there are', () => {
    const { listed, total } = matching(
      Array.from({ length: 60 }, (_, i) => wall(i)),
      ' WALL ',
    );

    expect([listed.length, total]).toEqual([50, 60]);
    expect(
      matching(
        Array.from({ length: 60 }, (_, i) => wall(i)),
        '',
        100,
      ).listed,
    ).toHaveLength(60);
  });
});
