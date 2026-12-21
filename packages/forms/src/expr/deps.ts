import type { Node, ParsedExpr } from './ast.js';
import { childrenOf } from './parser.js';

export interface RefUse {
  /** The repeating section for a projection (`rows.field`), otherwise `undefined`. */
  readonly rows: string | undefined;
  readonly field: string;
}

/** Every field an expression reads, once each, in first-use order. */
export function collectRefs(expr: ParsedExpr): readonly RefUse[] {
  const seen = new Map<string, RefUse>();
  const stack: Node[] = [expr.root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.kind === 'ref' && !seen.has(node.key))
      seen.set(node.key, { rows: node.rows, field: node.field });
    // Reverse so the first child is visited first and the order is source order.
    stack.push(...[...childrenOf(node)].reverse());
  }
  return [...seen.values()];
}

export type DependencyOrder =
  | { readonly ok: true; readonly order: readonly string[] }
  | { readonly ok: false; readonly cycle: readonly string[] };

/**
 * Orders nodes so every node comes after the nodes it depends on (design §2.5.5).
 * `graph` maps a node to what it depends on; dependencies that are not keys of the graph
 * (plain input fields) are ignored. A cycle is reported as a path that starts and ends on
 * the same node. Deterministic: ties follow the graph's insertion order.
 */
export function orderByDependencies(
  graph: ReadonlyMap<string, readonly string[]>,
): DependencyOrder {
  const remaining = new Map<string, Set<string>>();
  for (const [node, deps] of graph)
    remaining.set(node, new Set(deps.filter((dep) => graph.has(dep))));
  const order: string[] = [];
  for (let progressed = true; progressed && remaining.size > 0;) {
    progressed = false;
    for (const [node, deps] of remaining) {
      if (deps.size > 0) continue;
      order.push(node);
      remaining.delete(node);
      for (const other of remaining.values()) other.delete(node);
      progressed = true;
    }
  }
  if (remaining.size === 0) return { ok: true, order };
  return { ok: false, cycle: findCycle(remaining) };
}

/** Every remaining node has an unmet dependency, so walking dependencies must repeat a node. */
function findCycle(remaining: ReadonlyMap<string, ReadonlySet<string>>): readonly string[] {
  const path: string[] = [];
  const position = new Map<string, number>();
  let current: string | undefined = remaining.keys().next().value;
  while (current !== undefined && !position.has(current)) {
    position.set(current, path.length);
    path.push(current);
    current = remaining.get(current)?.values().next().value;
  }
  return current === undefined ? path : [...path.slice(position.get(current)), current];
}
