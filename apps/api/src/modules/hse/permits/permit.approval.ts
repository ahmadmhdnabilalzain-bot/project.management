/** What becomes of a permit's approval once the permit is over. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import type { StoredPermit } from './permit.repository.js';

export async function endApproval(
  engine: Pick<WorkflowEngineService, 'get' | 'systemWithdraw'>,
  tx: TenantTransaction,
  { workflowInstanceId }: StoredPermit,
): Promise<void> {
  if (workflowInstanceId === null) return;
  const { state } = await engine.get(tx, workflowInstanceId);
  if (state.status === 'closed') return;
  await engine.systemWithdraw(tx, { instanceId: workflowInstanceId, reasonCode: 'voided' });
}
