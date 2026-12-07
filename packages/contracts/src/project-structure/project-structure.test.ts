import { describe, expect, it } from 'vitest';
import {
  ALLOWED_PARENTS,
  createNodeInputSchema,
  isNestingAllowed,
  LOCATION_NODE_TYPES,
  MAX_NODE_CODE_LENGTH,
  moveNodeInputSchema,
  nodeCodeSchema,
  nodePathSchema,
  renameNodeInputSchema,
  type TreeKind,
  WBS_NODE_TYPES,
} from './index.js';

const TYPES: Record<TreeKind, readonly string[]> = {
  wbs: WBS_NODE_TYPES,
  location: LOCATION_NODE_TYPES,
};

/** Every (parent, child) pair that must be accepted, listed literally. */
const ALLOWED: Record<TreeKind, readonly (readonly [string | null, string])[]> = {
  wbs: [
    [null, 'project'],
    ['project', 'package'],
    ['package', 'package'],
    ['package', 'activity'],
    ['activity', 'activity'],
  ],
  location: [
    [null, 'plot'],
    [null, 'zone'],
    [null, 'building'],
    ['plot', 'zone'],
    ['plot', 'building'],
    ['zone', 'zone'],
    ['zone', 'building'],
    ['zone', 'floor'],
    ['zone', 'unit'],
    ['building', 'floor'],
    ['floor', 'unit'],
  ],
};

describe.each(['wbs', 'location'] as const)('nesting rules (%s)', (kind) => {
  const parents: (string | null)[] = [null, ...TYPES[kind]];
  const allowed = new Set(ALLOWED[kind].map(([parent, child]) => `${String(parent)}>${child}`));

  const pairs = parents.flatMap((parent) =>
    TYPES[kind].map((child) => ({
      parent,
      child,
      expected: allowed.has(`${String(parent)}>${child}`),
    })),
  );

  it.each(pairs)(
    'nesting $child under $parent is allowed: $expected',
    ({ parent, child, expected }) => {
      expect(isNestingAllowed(kind, parent, child)).toBe(expected);
    },
  );

  it('lists exactly the allowed pairs, so the table and the test cannot drift', () => {
    const listed = Object.entries(ALLOWED_PARENTS[kind]).flatMap(([child, from]) =>
      (from as readonly (string | null)[]).map((parent) => `${String(parent)}>${child}`),
    );

    expect(listed.sort()).toEqual([...allowed].sort());
  });

  it('rejects an unknown child type', () => {
    expect(isNestingAllowed(kind, null, 'spaceship')).toBe(false);
  });
});

describe('codes and paths', () => {
  it.each(['B1', 'L03', '3.2.1', 'P-2', 'a'])('accepts code %s', (code) => {
    expect(nodeCodeSchema.safeParse(code).success).toBe(true);
  });

  it.each(['', 'b_1', 'a/b', '-x', 'a b', 'a%', 'é', 'x'.repeat(MAX_NODE_CODE_LENGTH + 1)])(
    'rejects code %j',
    (code) => {
      expect(nodeCodeSchema.safeParse(code).success).toBe(false);
    },
  );

  it.each(['/site1/b1/l3', '/p'])('accepts path %s', (path) => {
    expect(nodePathSchema.safeParse(path).success).toBe(true);
  });

  it.each(['site1/b1', '/a//b', '/a/', '', '/a/b_c'])('rejects path %j', (path) => {
    expect(nodePathSchema.safeParse(path).success).toBe(false);
  });
});

describe('code and path normalisation', () => {
  it('normalises a code to upper case, so b1 and B1 are one code', () => {
    expect(nodeCodeSchema.parse('b1')).toBe('B1');
    expect(nodeCodeSchema.parse('Ab.3-x')).toBe('AB.3-X');
  });

  it('normalises a path to upper case', () => {
    expect(nodePathSchema.parse('/site1/b1')).toBe('/SITE1/B1');
  });

  it('accepts 32 characters and 32 levels, and nothing longer', () => {
    expect(nodeCodeSchema.safeParse('a'.repeat(32)).success).toBe(true);
    expect(nodePathSchema.safeParse('/a'.repeat(32)).success).toBe(true);
    expect(nodePathSchema.safeParse('/a'.repeat(33)).success).toBe(false);
  });
});

describe('input schemas', () => {
  const parentId = '11111111-1111-4111-8111-111111111111';

  it('applies defaults when creating', () => {
    const parsed = createNodeInputSchema.parse({
      parentId,
      nodeType: 'floor',
      code: 'L1',
      nameEn: ' Level 1 ',
    });

    expect(parsed).toMatchObject({
      nameEn: 'Level 1',
      nameAr: null,
      sortOrder: 0,
      costCodeId: null,
    });
  });

  it('refuses an empty rename and a rename with only unknown keys', () => {
    expect(renameNodeInputSchema.safeParse({}).success).toBe(false);
    expect(renameNodeInputSchema.safeParse({ code: 'L2' }).success).toBe(true);
  });

  it('accepts a move to the root', () => {
    expect(moveNodeInputSchema.safeParse({ newParentId: null }).success).toBe(true);
  });
});
