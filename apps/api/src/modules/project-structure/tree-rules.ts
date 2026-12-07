import { isNestingAllowed, isNodeTypeOf, MAX_TREE_DEPTH, type TreeKind } from '@pm/contracts';
import { ProjectStructureError, STRUCTURE_ERROR_REASONS } from './project-structure.errors.js';

/** Pure rules of the two trees. No I/O: everything here is unit-tested directly. */

const PATH_SEPARATOR = '/';

/** What the rules need to know about an existing node. */
export interface NodeRef {
  readonly id: string;
  readonly nodeType: string;
  readonly path: string;
  readonly depth: number;
}

export function assertNodeType(kind: TreeKind, nodeType: string): void {
  if (!isNodeTypeOf(kind, nodeType)) {
    throw new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.invalidInput,
      `"${nodeType}" is not a ${kind} node type.`,
    );
  }
}

/** A node of `childType` may sit under `parent` (null = it is a root) only as the nesting table allows. */
export function assertNestingAllowed(
  kind: TreeKind,
  parent: NodeRef | null,
  childType: string,
): void {
  if (!isNestingAllowed(kind, parent?.nodeType ?? null, childType)) {
    const where = parent === null ? 'at the root' : `under a ${parent.nodeType}`;
    throw new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.nestingNotAllowed,
      `A ${kind} node of type ${childType} cannot sit ${where}.`,
    );
  }
}

/** Path and depth of a node with `code` under `parent` (null = root). */
export function childPlacement(
  parent: NodeRef | null,
  code: string,
): { readonly path: string; readonly depth: number } {
  const depth = parent === null ? 0 : parent.depth + 1;
  if (depth >= MAX_TREE_DEPTH) {
    throw new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.depthExceeded,
      `A tree may be at most ${String(MAX_TREE_DEPTH)} levels deep.`,
    );
  }
  return { path: `${parent?.path ?? ''}${PATH_SEPARATOR}${code}`, depth };
}

/** True when `path` is `ancestor` itself or lies below it. Segment-aware: `/a/bc` is not below `/a/b`. */
export function isSameOrDescendant(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}${PATH_SEPARATOR}`);
}

/** Moving `node` under `newParent` must not make it its own ancestor. */
export function assertNoCycle(node: NodeRef, newParent: NodeRef | null): void {
  if (newParent !== null && isSameOrDescendant(newParent.path, node.path)) {
    throw new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.cycle,
      'A node cannot be moved under itself or one of its own descendants.',
    );
  }
}

/** Replaces the leading `from` of `path` with `to`. `path` must be `from` or below it. */
export function rebasePath(path: string, from: string, to: string): string {
  if (!isSameOrDescendant(path, from)) {
    throw new Error(`Path ${path} is not under ${from}.`);
  }
  return `${to}${path.slice(from.length)}`;
}

/** Where a subtree root ends up after a move or a rename, and how its descendants shift. */
export interface Relocation {
  readonly fromPath: string;
  readonly toPath: string;
  readonly depthDelta: number;
}

/**
 * Plans the new path of `node` under `newParent` with `newCode`.
 * Descendant paths follow with `rebasePath(path, fromPath, toPath)` and
 * their depth moves by `depthDelta`. `deepestDescendantDepth` is the depth of
 * the deepest live node in the subtree (the node's own depth if it is a leaf).
 */
export function planRelocation(
  node: NodeRef,
  newParent: NodeRef | null,
  newCode: string,
  deepestDescendantDepth: number,
): Relocation {
  assertNoCycle(node, newParent);
  const placement = childPlacement(newParent, newCode);
  const depthDelta = placement.depth - node.depth;
  if (deepestDescendantDepth + depthDelta >= MAX_TREE_DEPTH) {
    throw new ProjectStructureError(
      STRUCTURE_ERROR_REASONS.depthExceeded,
      `Moving this subtree would make the tree deeper than ${String(MAX_TREE_DEPTH)} levels.`,
    );
  }
  return { fromPath: node.path, toPath: placement.path, depthDelta };
}

/** Path of the parent, derived from a node's own path; null for a root. */
export function parentPathOf(path: string): string | null {
  const cut = path.lastIndexOf(PATH_SEPARATOR);
  return cut <= 0 ? null : path.slice(0, cut);
}

/** The paths of every ancestor, root first, excluding the node itself. */
export function ancestorPaths(path: string): string[] {
  const segments = path.split(PATH_SEPARATOR).slice(1);
  return segments
    .slice(0, -1)
    .map((_, index) => `${PATH_SEPARATOR}${segments.slice(0, index + 1).join(PATH_SEPARATOR)}`);
}

/**
 * The prefix every node strictly below `path` starts with. Queries use
 * `starts_with(path, prefix)`, not `LIKE`: `starts_with` is leakproof, so
 * Postgres may use the path index for it under row-level security, and
 * `LIKE` is not (it would force a sequential scan of every tenant row), and
 * there are no wildcards to escape.
 */
export function descendantPrefix(path: string): string {
  return `${path}${PATH_SEPARATOR}`;
}
