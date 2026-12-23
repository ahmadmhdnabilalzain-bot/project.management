import type { AuditWriter } from '../audit/audit-writer.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/**
 * What the key commands write to the audit chain (ADR-0019 D5.3, RULINGS §16). A run that changes
 * many keys records its start and its end, so a run that stopped half-way still shows.
 */
export const KEY_AUDIT_ACTIONS = {
  rewrapStarted: 'keys.person_data_rewrap_started',
  rewrapFinished: 'keys.person_data_rewrap_finished',
  recoveryStarted: 'keys.escrow_recovery_started',
  recoveryFinished: 'keys.escrow_recovery_finished',
  canaryPlanted: 'keys.canary_planted',
  keyMarkedLost: 'keys.person_data_key_lost',
  keyUnmarkedLost: 'keys.person_data_key_lost_cleared',
  lostKeyReplaced: 'keys.person_data_key_replaced',
  sessionKeyRotated: 'keys.session_key_rotated',
} as const;

export type KeyAuditAction = (typeof KEY_AUDIT_ACTIONS)[keyof typeof KEY_AUDIT_ACTIONS];

export async function recordKeyEvent(
  audit: Pick<AuditWriter, 'record'>,
  tx: TenantTransaction,
  tenantId: string,
  action: KeyAuditAction,
): Promise<void> {
  await audit.record(tx, {
    actorType: 'system',
    action,
    recordType: 'tenant',
    recordId: tenantId,
  });
}
