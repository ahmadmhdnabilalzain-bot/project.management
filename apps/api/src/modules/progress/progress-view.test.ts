import { describe, expect, it } from 'vitest';
import { decodeNodeCursor, encodeNodeCursor, isAfterCursor } from './progress-cursor.js';
import { NO_FIGURES, progressView, visibilityOf, type ViewNode } from './progress-view.js';

const node = (id: string, parentId: string | null, sortOrder = 0): ViewNode => ({
  id,
  parentId,
  code: id.toUpperCase(),
  sortOrder,
  name: id,
});

// root -> group (a, b), c
const NODES = [
  node('root', null),
  node('group', 'root'),
  node('a', 'group'),
  node('b', 'group', 1),
  node('c', 'root', 1),
];
const WEIGHTS = new Map([
  ['a', 400_000_000n],
  ['b', 200_000_000n],
  ['c', 400_000_000n],
]);
const view = (plannedPpm: [string, number][]) =>
  progressView({
    nodes: NODES,
    nanoByLeaf: WEIGHTS,
    claimedPpm: new Map([['a', 900_000]]),
    certifiedPpm: new Map([['a', 600_000]]),
    plannedPpm: new Map(plannedPpm),
  });

describe('progressView', () => {
  it('rolls certified, claimed and planned up separately, certified first', () => {
    const figures = view([
      ['a', 600_000],
      ['b', 600_000],
      ['c', 0],
    ]).figures('group');

    expect(figures).toEqual({
      certifiedBp: 4000,
      claimedBp: 6000,
      plannedBp: 6000,
      svPoints: -2000,
      adherenceBp: 6667,
      band: 'late',
    });
    expect(Object.keys(figures).slice(0, 2)).toEqual(['certifiedBp', 'claimedBp']);
  });

  it('gives no plan for a node with a weighted leaf that has none', () => {
    const partial = view([
      ['a', 600_000],
      ['b', 600_000],
    ]);

    expect(partial.figures('group').plannedBp).toBe(6000);
    expect(partial.figures('root')).toMatchObject({ plannedBp: null, svPoints: null, band: null });
  });

  it('gives no figures where nothing is weighted', () => {
    const unweighted = progressView({
      nodes: NODES,
      nanoByLeaf: new Map(),
      claimedPpm: new Map(),
      certifiedPpm: new Map(),
      plannedPpm: new Map(),
    });

    expect(unweighted.figures('root')).toEqual(NO_FIGURES);
  });
});

describe('visibilityOf', () => {
  it('lists a node with one visible leaf but withholds its roll-up', () => {
    const { shown, whole } = visibilityOf(view([]).tree, new Set(['a']));

    expect([shown('group'), whole('group')]).toEqual([true, false]);
    expect([shown('a'), whole('a')]).toEqual([true, true]);
    expect([shown('b'), shown('c')]).toEqual([false, false]);
  });

  it('gives the roll-up when every leaf under the node is visible', () => {
    const { whole } = visibilityOf(view([]).tree, new Set(['a', 'b']));

    expect([whole('group'), whole('root')]).toEqual([true, false]);
  });
});

describe('node cursor', () => {
  it('continues after the position it names', () => {
    const cursor = decodeNodeCursor(encodeNodeCursor({ sortOrder: 1, code: 'B' }));

    expect(isAfterCursor({ sortOrder: 1, code: 'C' }, cursor)).toBe(true);
    expect(isAfterCursor({ sortOrder: 2, code: 'A' }, cursor)).toBe(true);
    expect(isAfterCursor({ sortOrder: 1, code: 'B' }, cursor)).toBe(false);
  });

  it('refuses a text that is not a cursor', () => {
    expect(() => decodeNodeCursor('nonsense')).toThrow(/does not match the API contract/u);
  });
});
