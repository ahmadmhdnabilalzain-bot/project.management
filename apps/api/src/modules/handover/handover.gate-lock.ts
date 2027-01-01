/**
 * A write that can leave a taking over less ready than it was holds off a certification until it
 * commits. Taken before any row lock, so the two never wait on each other in a circle.
 */
import { lockProjectGate } from '../../platform/database/project-gate-lock.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { HandoverCaller } from './handover.access.js';

export function holdCertification(tx: TenantTransaction, caller: HandoverCaller): Promise<void> {
  const { tenantId } = caller.principal;
  return lockProjectGate(tx, { tenantId, projectId: caller.projectId, mode: 'shared' });
}
