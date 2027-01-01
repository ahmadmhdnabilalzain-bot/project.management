/**
 * The audit entry and the outbox event of each write, in the writing transaction. Identifiers only:
 * the audit log keeps hashes, from which a small amount could be guessed.
 */
import { variationChangedV1, type VariationStatus } from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { ContractCaller } from '../contracts/index.js';

export type VariationAuditAction =
  | 'variation.created'
  | 'variation.updated'
  | 'variation.early_warning'
  | 'variation.submitted'
  | 'variation.withdrawn'
  | 'variation.price_set'
  | 'variation.price_read'
  | 'variation.price_refused'
  | 'approval_policy.set'
  | 'approval_policy.read'
  | 'approval_policy.refused';

export interface RecordedChange {
  readonly id: string;
  readonly status: string;
  readonly rowVersion: number;
}

export class VariationRecords {
  constructor(
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly outbox: Pick<Outbox, 'emit'>,
  ) {}

  async note(
    tx: TenantTransaction,
    caller: ContractCaller,
    action: VariationAuditAction,
    recordId: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: action.startsWith('approval_policy') ? 'contract' : 'variation',
      recordId,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }

  /** A change of the register row: on record, and announced. */
  async changed(
    tx: TenantTransaction,
    caller: ContractCaller,
    action: VariationAuditAction,
    row: RecordedChange,
  ): Promise<void> {
    await this.note(tx, caller, action, row.id);
    await this.outbox.emit(tx, variationChangedV1, {
      aggregateId: row.id,
      aggregateVersion: row.rowVersion,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: { variation_id: row.id, status: row.status as VariationStatus },
    });
  }
}
