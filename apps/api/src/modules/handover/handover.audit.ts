/** Every change to the package is in the audit log, in the transaction that makes it. */
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { HandoverCaller } from './handover.access.js';

export function noteHandover(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  caller: HandoverCaller,
  action: string,
  record: { readonly type: string; readonly id: string },
  detail: Readonly<Record<string, unknown>> = {},
  before?: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  return audit.record(tx, {
    actorType: 'user',
    actorId: caller.principal.userId,
    action,
    recordType: record.type,
    recordId: record.id,
    ...(before === undefined ? {} : { before }),
    after: { projectId: caller.projectId, participantId: caller.participantId, ...detail },
  });
}
