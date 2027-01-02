import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { blockerLateNotices, blockers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** An open blocker past its date that nobody has been told of: ids only. */
export interface LateBlocker {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
}

/** The blockers open past their date on `today` that come after `after`, a page at a time. */
export type ListLate = (
  today: string,
  limit: number,
  after?: LateBlocker,
) => Promise<readonly LateBlocker[]>;

/** $1 today, $2 the page, $3 the last one looked at. */
export const LATE_BLOCKERS_SQL = `
  select b.id, b.tenant_id, b.project_id
    from blockers b
   where b.status = 'open' and b.needed_by < $1::date
     and not exists (
       select 1 from blocker_late_notices n
        where n.tenant_id = b.tenant_id and n.blocker_id = b.id)
     and ($3::uuid is null or b.id > $3::uuid)
   order by b.id
   limit $2`;

/** The listing as `pm_timer` runs it. */
export const listLateAs =
  (pool: Pick<Pool, 'query'>): ListLate =>
  async (today, limit, after) => {
    const values = [today, limit, after?.id ?? null];
    const { rows } = await pool.query<LateBlocker>(LATE_BLOCKERS_SQL, values);
    return rows;
  };

/**
 * Takes the notice of a blocker, in its project's scope. The blocker is locked and read again: it
 * may have been cleared since it was listed. `undefined` when there is nothing to report.
 */
export async function takeLateNotice(
  tx: TenantTransaction,
  late: LateBlocker,
  today: string,
  at: Date,
): Promise<string | undefined> {
  const [stored] = await tx
    .select({ status: blockers.status, neededBy: blockers.neededBy })
    .from(blockers)
    .where(eq(blockers.id, late.id))
    .for('update');
  if (stored?.status !== 'open' || stored.neededBy >= today) return undefined;
  const [notice] = await tx
    .insert(blockerLateNotices)
    .values({ tenantId: late.tenant_id, projectId: late.project_id, blockerId: late.id, at })
    .onConflictDoNothing()
    .returning({ id: blockerLateNotices.id });
  return notice?.id;
}
