import type { WorkPackageName } from '@pm/contracts';
import { inArray, sql } from 'drizzle-orm';
import { wbsNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/**
 * What each node is part of, outermost first, without the project itself. Codes are unique only by
 * path, so this is what tells two packages that look alike apart. It follows `parent_id`, not the
 * text of the path, which an archived node may share with a live one.
 */
export async function parentsOf(
  tx: TenantTransaction,
  nodeIds: readonly string[],
): Promise<ReadonlyMap<string, readonly WorkPackageName[]>> {
  const found = new Map<string, WorkPackageName[]>(nodeIds.map((id) => [id, []]));
  if (nodeIds.length === 0) return found;
  const { rows } = await tx.execute<{
    of: string;
    code: string;
    nameEn: string;
    nameAr: string | null;
  }>(sql`
    with recursive up as (
      select ${wbsNodes.id} as of, ${wbsNodes.parentId} as parent_id
        from ${wbsNodes} where ${inArray(wbsNodes.id, [...nodeIds])}
      union all
      select up.of, node.parent_id from up join wbs_nodes node on node.id = up.parent_id
    )
    select up.of, node.code, node.name_en as "nameEn", node.name_ar as "nameAr"
      from up join wbs_nodes node on node.id = up.parent_id
     where node.parent_id is not null
     order by node.depth`);
  for (const { of, ...parent } of rows) found.get(of)?.push(parent);
  return found;
}
