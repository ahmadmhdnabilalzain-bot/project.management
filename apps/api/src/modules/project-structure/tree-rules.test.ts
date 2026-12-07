import {
  ALLOWED_PARENTS,
  LOCATION_NODE_TYPES,
  MAX_TREE_DEPTH,
  WBS_NODE_TYPES,
  type TreeKind,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { ProjectStructureError } from './project-structure.errors.js';
import {
  ancestorPaths,
  assertNestingAllowed,
  assertNodeType,
  assertNoCycle,
  childPlacement,
  descendantPrefix,
  isSameOrDescendant,
  parentPathOf,
  planRelocation,
  rebasePath,
  type NodeRef,
} from './tree-rules.js';

const ref = (nodeType: string, path: string): NodeRef => ({
  id: path,
  nodeType,
  path,
  depth: path.split('/').length - LEAD_SEGMENTS,
});

/** Depth of `/p/z1/b1/L1` in the 3-level subtree used below (`/p/z1` is depth 1). */
const LEAF_DEPTH = 3;
const LEAD_SEGMENTS = 2;
const TWO_LEVELS = 2;

const TYPES: Record<TreeKind, readonly string[]> = {
  wbs: WBS_NODE_TYPES,
  location: LOCATION_NODE_TYPES,
};

describe.each(['wbs', 'location'] as const)('assertNestingAllowed (%s)', (kind) => {
  const rules: Record<string, readonly (string | null)[]> = ALLOWED_PARENTS[kind];
  const parents: (string | null)[] = [null, ...TYPES[kind]];
  const pairs = parents.flatMap((parent) =>
    TYPES[kind].map((child) => ({
      parent,
      child,
      allowed: rules[child]?.includes(parent) ?? false,
    })),
  );

  it.each(pairs)('$child under $parent: allowed=$allowed', ({ parent, child, allowed }) => {
    const parentRef = parent === null ? null : ref(parent, '/p');
    const attempt = () => {
      assertNestingAllowed(kind, parentRef, child);
    };

    if (allowed) {
      expect(attempt).not.toThrow();
    } else {
      expect(attempt).toThrow(expect.objectContaining({ reason: 'NESTING_NOT_ALLOWED' }) as Error);
    }
  });
});

describe('assertNodeType', () => {
  it('rejects a type of the other tree', () => {
    expect(() => {
      assertNodeType('wbs', 'floor');
    }).toThrow(ProjectStructureError);
    expect(() => {
      assertNodeType('location', 'activity');
    }).toThrow(ProjectStructureError);
  });
});

describe('paths', () => {
  it('builds a path and depth under a parent and at the root', () => {
    expect(childPlacement(null, 'site1')).toEqual({ path: '/site1', depth: 0 });
    expect(childPlacement(ref('building', '/site1/b1'), 'L3')).toEqual({
      path: '/site1/b1/L3',
      depth: TWO_LEVELS,
    });
  });

  it('refuses to grow past the maximum depth', () => {
    const deepest = { id: 'x', nodeType: 'zone', path: '/a', depth: MAX_TREE_DEPTH - 1 };

    expect(() => childPlacement(deepest, 'z')).toThrow(
      expect.objectContaining({ reason: 'DEPTH_EXCEEDED' }) as Error,
    );
  });

  it('matches descendants by whole segments only', () => {
    expect(isSameOrDescendant('/a/b', '/a/b')).toBe(true);
    expect(isSameOrDescendant('/a/b/c', '/a/b')).toBe(true);
    expect(isSameOrDescendant('/a/bc', '/a/b')).toBe(false);
    expect(isSameOrDescendant('/a', '/a/b')).toBe(false);
  });

  it('derives the parent path and the ancestor paths', () => {
    expect(parentPathOf('/a/b/c')).toBe('/a/b');
    expect(parentPathOf('/a')).toBeNull();
    expect(ancestorPaths('/a/b/c')).toEqual(['/a', '/a/b']);
    expect(ancestorPaths('/a')).toEqual([]);
  });

  it('derives the prefix of everything strictly below a path', () => {
    expect(descendantPrefix('/a/b')).toBe('/a/b/');
  });
});

describe('cycle prevention', () => {
  const node = ref('zone', '/p/z1');

  it('refuses a move under the node itself', () => {
    expect(() => {
      assertNoCycle(node, node);
    }).toThrow(expect.objectContaining({ reason: 'CYCLE' }) as Error);
  });

  it('refuses a move under a descendant, however deep', () => {
    expect(() => {
      assertNoCycle(node, ref('floor', '/p/z1/b1/l2'));
    }).toThrow(expect.objectContaining({ reason: 'CYCLE' }) as Error);
  });

  it('allows a move under a sibling whose code merely starts the same', () => {
    expect(() => {
      assertNoCycle(node, ref('zone', '/p/z10'));
    }).not.toThrow();
  });

  it('allows a move to the root level', () => {
    expect(() => {
      assertNoCycle(node, null);
    }).not.toThrow();
  });
});

describe('planRelocation of a 3-level subtree', () => {
  // /p/z1 (depth 1) with /p/z1/b1 (2) and /p/z1/b1/L1 (3) below it.
  const subtreeRoot: NodeRef = { id: 'z1', nodeType: 'zone', path: '/p/z1', depth: 1 };
  const descendants = ['/p/z1', '/p/z1/b1', '/p/z1/b1/L1'];

  it('rewrites every path and shifts every depth when the subtree moves to the root', () => {
    const plan = planRelocation(subtreeRoot, null, 'z1', LEAF_DEPTH);

    expect(plan).toEqual({ fromPath: '/p/z1', toPath: '/z1', depthDelta: -1 });
    expect(descendants.map((path) => rebasePath(path, plan.fromPath, plan.toPath))).toEqual([
      '/z1',
      '/z1/b1',
      '/z1/b1/L1',
    ]);
  });

  it('rewrites every path when the node is renamed', () => {
    const plan = planRelocation(subtreeRoot, ref('plot', '/p'), 'zone-a', LEAF_DEPTH);

    expect(plan).toEqual({ fromPath: '/p/z1', toPath: '/p/zone-a', depthDelta: 0 });
    expect(descendants.map((path) => rebasePath(path, plan.fromPath, plan.toPath))).toEqual([
      '/p/zone-a',
      '/p/zone-a/b1',
      '/p/zone-a/b1/L1',
    ]);
  });

  it('shifts depth down when moved deeper', () => {
    const plan = planRelocation(subtreeRoot, ref('zone', '/q/y/w'), 'z1', LEAF_DEPTH);

    expect(plan).toEqual({ fromPath: '/p/z1', toPath: '/q/y/w/z1', depthDelta: TWO_LEVELS });
  });

  it('refuses a move that would push a descendant past the maximum depth', () => {
    const parent: NodeRef = {
      id: 'q',
      nodeType: 'zone',
      path: '/q',
      depth: MAX_TREE_DEPTH - LEAF_DEPTH,
    };

    expect(() => planRelocation(subtreeRoot, parent, 'z1', LEAF_DEPTH)).toThrow(
      expect.objectContaining({ reason: 'DEPTH_EXCEEDED' }) as Error,
    );
  });

  it('refuses a plan that is a cycle', () => {
    expect(() =>
      planRelocation(subtreeRoot, ref('building', '/p/z1/b1'), 'z1', LEAF_DEPTH),
    ).toThrow(expect.objectContaining({ reason: 'CYCLE' }) as Error);
  });

  it('rebasePath rejects a path outside the subtree', () => {
    expect(() => rebasePath('/other/x', '/p/z1', '/z1')).toThrow();
  });
});
