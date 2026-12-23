import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** An open approval with no open step: nobody can decide it as it stands. Ids only. */
export interface StuckInstance extends Record<string, unknown> {
  readonly instanceClass: 'wsh' | 'grt' | 'con';
  readonly instanceId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  /** Steps that can be reassigned. Zero means nothing can reach the instance. */
  readonly unassignableSteps: number;
}

/**
 * Every stuck approval of the transaction's tenant, across projects. For an operator's check:
 * run it with `withTenant`; a transaction that binds a company is told nothing. Repairs nothing.
 */
export async function findStuckInstances(tx: TenantTransaction): Promise<StuckInstance[]> {
  const result = await tx.execute<StuckInstance>(sql`
    select instance_class as "instanceClass", instance_id as "instanceId",
           project_id as "projectId", record_type as "recordType", record_id as "recordId",
           unassignable_steps as "unassignableSteps"
      from workflow_stuck_instances()
     order by project_id, instance_id
  `);
  return result.rows;
}
