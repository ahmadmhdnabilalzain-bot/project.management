/** The audit entry and the outbox event of each write, in the writing transaction. */
import { eotClaimChangedV1, type EotStatus } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { ContractCaller } from '../../contracts/index.js';
import type { StoredClaim } from './eot.repository.js';

export type ClaimAuditAction =
  | 'eot_claim.created'
  | 'eot_claim.updated'
  | 'eot_claim.notice_recorded'
  | 'eot_claim.link_added'
  | 'eot_claim.submitted'
  | 'eot_claim.withdrawn'
  | 'eot_claim.determination_recorded';

/** What a write changed. The audit log keeps only a hash of each side. */
export interface ClaimHistory {
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
}

export class EotRecords {
  constructor(
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly outbox: Pick<Outbox, 'emit'>,
  ) {}

  /** A step of the chain moved the claim. */
  async followed(tx: TenantTransaction, row: StoredClaim): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'system',
      action: 'eot_claim.status_changed',
      recordType: 'eot_claim',
      recordId: row.id,
      after: { projectId: row.projectId, status: row.status },
    });
    await this.outbox.emit(tx, eotClaimChangedV1, {
      aggregateId: row.id,
      aggregateVersion: row.rowVersion,
      projectId: row.projectId,
      actor: { type: 'system' },
      payload: { eot_claim_id: row.id, status: row.status as EotStatus },
    });
  }

  async changed(
    tx: TenantTransaction,
    caller: ContractCaller,
    action: ClaimAuditAction,
    row: StoredClaim,
    history: ClaimHistory = {},
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: 'eot_claim',
      recordId: row.id,
      before: history.before,
      after: history.after ?? { projectId: caller.projectId, participantId: caller.participantId },
    });
    await this.outbox.emit(tx, eotClaimChangedV1, {
      aggregateId: row.id,
      aggregateVersion: row.rowVersion,
      projectId: row.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: { eot_claim_id: row.id, status: row.status as EotStatus },
    });
  }
}
