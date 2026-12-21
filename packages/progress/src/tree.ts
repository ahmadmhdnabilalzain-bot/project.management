import { ProgressError, inputInvalid } from './errors.js';
import { assertInt } from './int.js';

/** One WBS node as the progress maths sees it. Ids are opaque; `code` is the uppercase WBS code. */
export interface WbsNodeInput {
  readonly id: string;
  readonly parentId: string | null;
  readonly code: string;
  readonly sortOrder: number;
}

export interface WbsTree {
  readonly rootId: string;
  readonly nodes: ReadonlyMap<string, WbsNodeInput>;
  /** Children of every node in `(sortOrder, code)` order. A leaf maps to an empty array. */
  readonly children: ReadonlyMap<string, readonly string[]>;
  /** Parents before children, siblings in `(sortOrder, code)` order. */
  readonly preorder: readonly string[];
  readonly depth: ReadonlyMap<string, number>;
}

function compareSiblings(a: WbsNodeInput, b: WbsNodeInput): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  // Code-unit comparison, not locale-aware: the order must be identical on every server.
  if (a.code < b.code) return -1;
  return a.code > b.code ? 1 : 0;
}

function treeInvalid(message: string, context: Record<string, string>): ProgressError {
  return new ProgressError('PROGRESS_TREE_INVALID', message, context);
}

function indexNodes(input: readonly WbsNodeInput[]): Map<string, WbsNodeInput> {
  const nodes = new Map<string, WbsNodeInput>();
  for (const node of input) {
    assertInt(node.sortOrder, `node ${node.id} sortOrder`);
    if (nodes.has(node.id)) throw treeInvalid('duplicate node id', { nodeId: node.id });
    nodes.set(node.id, node);
  }
  return nodes;
}

function groupChildren(nodes: ReadonlyMap<string, WbsNodeInput>): {
  rootId: string;
  byParent: Map<string, WbsNodeInput[]>;
} {
  const byParent = new Map<string, WbsNodeInput[]>();
  const roots: string[] = [];
  for (const node of nodes.values()) {
    byParent.set(node.id, byParent.get(node.id) ?? []);
    if (node.parentId === null) {
      roots.push(node.id);
      continue;
    }
    if (!nodes.has(node.parentId)) {
      throw treeInvalid('parent does not exist', { nodeId: node.id, parentId: node.parentId });
    }
    const siblings = byParent.get(node.parentId) ?? [];
    siblings.push(node);
    byParent.set(node.parentId, siblings);
  }
  const [rootId, ...extraRoots] = roots;
  if (rootId === undefined) throw treeInvalid('tree has no root', {});
  if (extraRoots.length > 0) throw treeInvalid('tree has more than one root', { rootId });
  return { rootId, byParent };
}

/**
 * Validates the node list and builds the traversal orders every other function relies on. Builds
 * iteratively, so a deep tree cannot overflow the call stack.
 */
export function buildTree(input: readonly WbsNodeInput[]): WbsTree {
  const nodes = indexNodes(input);
  const { rootId, byParent } = groupChildren(nodes);
  const children = new Map<string, readonly string[]>();
  for (const [parentId, kids] of byParent) {
    kids.sort(compareSiblings);
    for (let i = 1; i < kids.length; i += 1) {
      const previous = kids[i - 1];
      const current = kids[i];
      if (previous?.code === current?.code && current !== undefined) {
        throw treeInvalid('sibling codes must be unique', { parentId, code: current.code });
      }
    }
    children.set(
      parentId,
      kids.map((kid) => kid.id),
    );
  }

  const preorder: string[] = [];
  const depth = new Map<string, number>([[rootId, 0]]);
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined) break;
    preorder.push(id);
    const kids = children.get(id) ?? [];
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      const kid = kids[i];
      if (kid === undefined) continue;
      depth.set(kid, (depth.get(id) ?? 0) + 1);
      stack.push(kid);
    }
  }
  if (preorder.length !== nodes.size) {
    throw treeInvalid('nodes are not reachable from the root (cycle)', {
      reached: String(preorder.length),
    });
  }
  return { rootId, nodes, children, preorder, depth };
}

export function isLeaf(tree: WbsTree, id: string): boolean {
  return (tree.children.get(id) ?? []).length === 0;
}

/** Leaves in tree (preorder) order. */
export function leafIds(tree: WbsTree): string[] {
  return tree.preorder.filter((id) => isLeaf(tree, id));
}

export function requireNode(tree: WbsTree, id: string): WbsNodeInput {
  const node = tree.nodes.get(id);
  if (node === undefined) throw inputInvalid('nodeId', `is not in the tree: ${id}`);
  return node;
}
