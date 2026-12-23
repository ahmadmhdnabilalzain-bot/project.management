import { lockBaseline } from '../../src/modules/progress/baseline-lock.js';
import { Database } from '../../src/platform/database/database.js';
import type { DemoHarness } from './progress-demo.js';
import { PEOPLE, PROJECT, TENANT } from './progress-scenario.js';

/** An unlocked revision of the demo baseline with the version number `versionNo`. */
export async function insertRevision(harness: DemoHarness, versionNo: number): Promise<string> {
  const result = await harness.postgres.adminPool.query<{ id: string }>(
    `insert into baseline_programme (tenant_id, project_id, kind, version_no, weight_set_id)
     select tenant_id, project_id, 'revised', $1, weight_set_id from baseline_programme
     where version_no = 1 returning id`,
    [versionNo],
  );
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('The demo has no first baseline.');
  return id;
}

export function insertItem(
  harness: DemoHarness,
  baselineId: string,
  wbsNodeId: string,
  [start, finish]: readonly [string, string],
): Promise<unknown> {
  return harness.postgres.adminPool.query(
    `insert into baseline_programme_item
       (tenant_id, project_id, baseline_id, wbs_node_id, planned_start, planned_finish,
        planned_working_days)
     values ($1, $2, $3, $4, $5, $6, 0)`,
    [TENANT, PROJECT, baselineId, wbsNodeId, start, finish],
  );
}

export const addHoliday = (harness: DemoHarness, date: string): Promise<unknown> =>
  harness.postgres.adminPool.query(
    'insert into tenant_calendar_holiday (tenant_id, holiday_date) values ($1, $2)',
    [TENANT, date],
  );

/** Locks as provisioning does, which stores the calendar with the baseline. */
export function lockAsProvisioning(harness: DemoHarness, baselineId: string): Promise<void> {
  const provisioning = new Database(harness.postgres.adminPool, 10_000, {
    requireRestrictedRole: false,
  });
  return provisioning.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
    lockBaseline(tx, { tenantId: TENANT, baselineId, lockedBy: PEOPLE.manager.userId }),
  );
}
