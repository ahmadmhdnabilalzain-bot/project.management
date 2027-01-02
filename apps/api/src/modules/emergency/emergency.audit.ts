import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EmergencyViewer } from './emergency.access.js';

export type EmergencyAction =
  | 'emergency.entry_created'
  | 'emergency.entry_changed'
  | 'emergency.entry_retired'
  | 'emergency.reordered'
  | 'emergency.external_changed'
  | 'emergency.plan_changed'
  | 'emergency.plan_confirmed'
  | 'emergency.poster_printed';

/**
 * The log holds no number and no name, and no digest of one: a phone number is short enough to be
 * found again from its hash. A change of number is recorded as a fact.
 */
export function record(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  { principal, projectId }: EmergencyViewer,
  action: EmergencyAction,
  recordType: 'emergency_plan' | 'emergency_entry' | 'emergency_external_contact',
  recordId: string,
  after: Record<string, unknown> = {},
) {
  return audit.record(tx, {
    actorType: 'user',
    actorId: principal.userId,
    action,
    recordType,
    recordId,
    after: { projectId, ...after },
  });
}
