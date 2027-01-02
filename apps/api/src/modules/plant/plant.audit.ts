/** Every change to the register is in the audit log, in the transaction that makes it. */
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { PlantCaller } from './plant.access.js';

export function notePlant(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  caller: PlantCaller,
  action: string,
  record: { readonly type: string; readonly id: string },
  detail: Readonly<Record<string, unknown>> = {},
): Promise<unknown> {
  return audit.record(tx, {
    actorType: 'user',
    actorId: caller.principal.userId,
    action,
    recordType: record.type,
    recordId: record.id,
    after: { projectId: caller.projectId, participantId: caller.participantId, ...detail },
  });
}
