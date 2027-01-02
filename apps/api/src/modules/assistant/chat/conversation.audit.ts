/** Audit events of the assistant: ids, counts and a hash, never a word of what was said. */
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Asker } from './asker.js';

export async function recordConversationEvent(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  asker: Asker,
  action: string,
  recordId: string,
  after: Record<string, unknown>,
): Promise<void> {
  await audit.record(tx, {
    actorType: 'user',
    actorId: asker.principal.userId,
    action,
    recordType: 'assistant_conversation',
    recordId,
    after,
  });
}
