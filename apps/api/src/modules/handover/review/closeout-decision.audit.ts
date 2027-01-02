import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** The handover audit entry of a step decision, in the decision's own transaction. */
export function noteDecision(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  cause: { readonly userId: string },
  entry: {
    readonly action: string;
    readonly record: { readonly type: string; readonly id: string };
    readonly detail: Readonly<Record<string, unknown>>;
  },
): Promise<unknown> {
  return audit.record(tx, {
    actorType: 'user',
    actorId: cause.userId,
    action: entry.action,
    recordType: entry.record.type,
    recordId: entry.record.id,
    after: entry.detail,
  });
}
