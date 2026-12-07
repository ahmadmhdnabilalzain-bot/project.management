import { z } from 'zod';

/**
 * The two per-project trees (spec 01 §4.3): the WBS answers "what" (work), the
 * LBS answers "where" (places). The database tables are `wbs_nodes` and
 * `location_nodes`; spec 01 calls the second one `lbs_node`.
 */
export const TREE_KINDS = ['wbs', 'location'] as const;
export const treeKindSchema = z.enum(TREE_KINDS);
export type TreeKind = z.infer<typeof treeKindSchema>;

/** Spec 03 §4.3 `WbsNode.node_type`. */
export const WBS_NODE_TYPES = ['project', 'package', 'activity'] as const;
export const wbsNodeTypeSchema = z.enum(WBS_NODE_TYPES);
export type WbsNodeType = z.infer<typeof wbsNodeTypeSchema>;

/** Spec 01 §4.2 `lbs_node` level types, in the order of the §4.3 hierarchy. */
export const LOCATION_NODE_TYPES = ['plot', 'zone', 'building', 'floor', 'unit'] as const;
export const locationNodeTypeSchema = z.enum(LOCATION_NODE_TYPES);
export type LocationNodeType = z.infer<typeof locationNodeTypeSchema>;

export const NODE_TYPES_BY_KIND = {
  wbs: WBS_NODE_TYPES,
  location: LOCATION_NODE_TYPES,
} as const satisfies Record<TreeKind, readonly string[]>;

/**
 * Nesting rules: for each node type, the node types it may sit directly under.
 * `null` in the list means "may be a root of the tree".
 *
 * WBS: one `project` root; `package` under the project or another package;
 * `activity` under a package or another activity.
 *
 * LBS (spec 01 §4.3 "plot > zone > building > floor > unit", arbitrary depth):
 * roots are plot, zone or building. A zone nests in a plot or a zone, a
 * building in a plot or a zone, a floor in a building or a zone, and a unit in
 * a floor or a zone (a villa sits directly in a zone).
 */
export const ALLOWED_PARENTS = {
  wbs: {
    project: [null],
    package: ['project', 'package'],
    activity: ['package', 'activity'],
  },
  location: {
    plot: [null],
    zone: [null, 'plot', 'zone'],
    building: [null, 'plot', 'zone'],
    floor: ['building', 'zone'],
    unit: ['floor', 'zone'],
  },
} as const;

/** True when a node of `childType` may have a parent of `parentType` (`null` = no parent, a root). */
export function isNestingAllowed(
  kind: TreeKind,
  parentType: string | null,
  childType: string,
): boolean {
  const rules: Record<string, readonly (string | null)[] | undefined> = ALLOWED_PARENTS[kind];
  const allowed = rules[childType];
  return allowed?.includes(parentType) ?? false;
}

export function isNodeTypeOf(kind: TreeKind, value: string): boolean {
  return (NODE_TYPES_BY_KIND[kind] as readonly string[]).includes(value);
}
