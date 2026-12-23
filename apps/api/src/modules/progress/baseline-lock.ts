import { sql } from 'drizzle-orm';
import { DEFAULT_WEEKEND } from '../../platform/calendar/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface BaselineLock {
  readonly tenantId: string;
  readonly baselineId: string;
  readonly lockedBy: string;
}

/**
 * Locks a baseline and, in the same statement, stores the working calendar it is locked with: the
 * tenant's weekend and its days off from the first to the last date of the baseline. The plan of a
 * locked baseline is computed from that copy, so a calendar changed later never moves it
 * (RULINGS §29). Every path that locks a baseline goes through here.
 *
 * Runs on a provisioning connection, which row-level security may not bind: hence the tenant
 * filters.
 */
export async function lockBaseline(tx: TenantTransaction, lock: BaselineLock): Promise<void> {
  // First the writers' lock, so the dates read below include every row already being written.
  await tx.execute(sql`select progress_lock_baseline(${lock.baselineId})`);
  const result = await tx.execute(sql`
    update baseline_programme b set
      locked_at = now(),
      locked_by = ${lock.lockedBy},
      weekend_days = coalesce(
        (select c.weekend_days from tenant_calendar c where c.tenant_id = b.tenant_id),
        ${`{${DEFAULT_WEEKEND.join(',')}}`}::smallint[]),
      days_off = array(
        select h.holiday_date from tenant_calendar_holiday h,
          (select min(dated.first) as first, max(dated.last) as last from (
             select planned_start as first, planned_finish as last
             from baseline_programme_item where baseline_id = b.id
             union all
             select point_date, point_date from planned_curve_override where baseline_id = b.id
           ) dated) span
        where h.tenant_id = b.tenant_id and h.holiday_date between span.first and span.last
        order by h.holiday_date)
    where b.tenant_id = ${lock.tenantId} and b.id = ${lock.baselineId} and b.locked_at is null`);
  if (result.rowCount !== 1) {
    throw new Error(`Baseline ${lock.baselineId} is not an unlocked baseline of this tenant.`);
  }
}
