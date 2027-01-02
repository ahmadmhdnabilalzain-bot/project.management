/**
 * Whether another company's unfinished work holds an activity: the one fact of the others that an
 * own-company view is told (design programme.md §6). Stored, because that reader cannot see them.
 */
import { and, eq, sql } from 'drizzle-orm';
import { programmeActivity } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** Which activities another company's unfinished work holds (look-ahead, design §6). */
export async function markHeldByOthers(tx: TenantTransaction, projectId: string): Promise<void> {
  await tx.execute(sql`
    with held as (
      select a.id, exists (
        select 1 from programme_link l
        join programme_activity p
          on p.tenant_id = l.tenant_id and p.project_id = l.project_id and p.id = l.predecessor_id
        where l.tenant_id = a.tenant_id and l.project_id = a.project_id and l.successor_id = a.id
          and p.responsible_org_id is distinct from a.responsible_org_id
          and case when l.type in ('SS', 'SF') then p.actual_start is null
                   else p.actual_finish is null end
      ) as value
      from programme_activity a
      where a.project_id = ${projectId}
    )
    update programme_activity a set held_by_others = held.value
    from held
    where a.project_id = ${projectId} and a.id = held.id
      and a.held_by_others is distinct from held.value`);
}

export async function heldByOthers(
  tx: TenantTransaction,
  projectId: string,
): Promise<ReadonlySet<string>> {
  const rows = await tx
    .select({ id: programmeActivity.id })
    .from(programmeActivity)
    .where(
      and(eq(programmeActivity.projectId, projectId), eq(programmeActivity.heldByOthers, true)),
    );
  return new Set(rows.map((row) => row.id));
}
