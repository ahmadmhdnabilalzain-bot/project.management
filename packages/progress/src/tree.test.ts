import { describe, expect, it } from 'vitest';
import { buildTree, isLeaf, leafIds, requireNode, type WbsNodeInput } from './tree.js';

const node = (id: string, parentId: string | null, sortOrder = 0, code = id): WbsNodeInput => ({
  id,
  parentId,
  code,
  sortOrder,
});

describe('buildTree', () => {
  it('orders siblings by sortOrder then code, whatever the input order', () => {
    const forward = [
      node('P', null),
      node('b', 'P', 1, 'B'),
      node('a', 'P', 1, 'A'),
      node('z', 'P', 0, 'Z'),
    ];
    const tree = buildTree(forward);
    expect(tree.children.get('P')).toEqual(['z', 'a', 'b']);
    expect(buildTree([...forward].reverse()).preorder).toEqual(tree.preorder);
    expect(leafIds(tree)).toEqual(['z', 'a', 'b']);
  });

  it('records depth and leaf-ness', () => {
    const tree = buildTree([node('P', null), node('A', 'P'), node('A1', 'A')]);
    expect(tree.depth.get('A1')).toBe(2);
    expect(isLeaf(tree, 'A')).toBe(false);
    expect(isLeaf(tree, 'A1')).toBe(true);
    expect(requireNode(tree, 'A').code).toBe('A');
    expect(() => requireNode(tree, 'nope')).toThrow(/not in the tree/u);
  });

  it.each([
    ['no nodes', [], 'tree has no root'],
    ['two roots', [node('P', null), node('Q', null)], 'more than one root'],
    ['a duplicate id', [node('P', null), node('P', null)], 'duplicate node id'],
    ['a missing parent', [node('P', null), node('A', 'ghost')], 'parent does not exist'],
    [
      'duplicate sibling codes',
      [node('P', null), node('a', 'P', 0, 'X'), node('b', 'P', 0, 'X')],
      'unique',
    ],
    ['a cycle', [node('P', null), node('A', 'B'), node('B', 'A')], 'not reachable from the root'],
  ])('rejects %s', (_label, nodes, message) => {
    expect(() => buildTree(nodes)).toThrow(
      expect.objectContaining({
        code: 'PROGRESS_TREE_INVALID',
        message: expect.stringContaining(message) as string,
      }) as Error,
    );
  });

  it('rejects a fractional sortOrder', () => {
    expect(() => buildTree([node('P', null, 0.5)])).toThrow(/safe integer/u);
  });
});
