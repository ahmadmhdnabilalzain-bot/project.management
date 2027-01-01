import type { WorkPackageName } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

type Tree = 'wbs_nodes' | 'location_nodes';

/**
 * What each node of a tree is part of, outermost first. Codes are unique only by path, so this is
 * what tells two nodes that look alike apart. It follows `parent_id`, not the text of the path,
 * which an archived node may share with a live one.
 */
async function ancestorsOf(
  tx: TenantTransaction,
  tree: Tree,
  nodeIds: readonly string[],
): Promise<ReadonlyMap<string, readonly WorkPackageName[]>> {
  const found = new Map<string, WorkPackageName[]>(nodeIds.map((id) => [id, []]));
  if (nodeIds.length === 0) return found;
  const table = sql.identifier(tree);
  // The top of a work breakdown is the project itself and names nothing; that of locations does.
  const withoutTop = tree === 'wbs_nodes' ? sql`where node.parent_id is not null` : sql``;
  const ids = sql.join(
    nodeIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const { rows } = await tx.execute<{
    of: string;
    code: string;
    nameEn: string;
    nameAr: string | null;
  }>(sql`
    with recursive up as (
      select start.id as of, start.parent_id from ${table} start where start.id in (${ids})
      union all
      select up.of, node.parent_id from up join ${table} node on node.id = up.parent_id
    )
    select up.of, node.code, node.name_en as "nameEn", node.name_ar as "nameAr"
      from up join ${table} node on node.id = up.parent_id
     ${withoutTop}
     order by node.depth`);
  for (const { of, ...parent } of rows) found.get(of)?.push(parent);
  return found;
}

export const parentsOf = (tx: TenantTransaction, nodeIds: readonly string[]) =>
  ancestorsOf(tx, 'wbs_nodes', nodeIds);

export const locationParentsOf = (tx: TenantTransaction, nodeIds: readonly string[]) =>
  ancestorsOf(tx, 'location_nodes', nodeIds);
