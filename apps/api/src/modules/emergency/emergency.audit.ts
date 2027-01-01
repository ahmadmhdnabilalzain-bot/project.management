import { createHash } from 'node:crypto';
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
  | 'emergency.plan_confirmed';

/** The log holds no number and no name: a change of phone is two hashes (design section 9). */
export const phoneHash = (phone: string | null): string | null =>
  phone === null ? null : createHash('sha256').update(phone).digest('hex');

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
