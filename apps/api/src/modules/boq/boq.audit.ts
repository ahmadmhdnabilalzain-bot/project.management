/** What was done to a bill: ids and counts only, never a value, a file name or a hash. */
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BoqCaller } from './boq.access.js';
import { BOQ_RECORD_TYPE } from './persistence/schema.js';

export type BoqAudit = Pick<AuditWriter, 'record'>;

export async function noteBill(
  audit: BoqAudit,
  tx: TenantTransaction,
  caller: BoqCaller,
  action: string,
  billId: string,
  counts: Readonly<Record<string, string | number>> = {},
): Promise<void> {
  await audit.record(tx, {
    actorType: 'user',
    actorId: caller.principal.userId,
    action,
    recordType: BOQ_RECORD_TYPE,
    recordId: billId,
    after: { projectId: caller.projectId, participantId: caller.participantId, ...counts },
  });
}
