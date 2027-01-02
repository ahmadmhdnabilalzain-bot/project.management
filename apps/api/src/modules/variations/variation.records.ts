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
  | 'variation.recalled'
  | 'variation.withdrawn'
  | 'variation.price_set'
  | 'variation.price_read'
  | 'variation.price_refused'
  | 'approval_policy.set'
  | 'approval_policy.read'
  | 'approval_policy.refused'
  | 'deviation.raised'
  | 'deviation.updated'
  | 'deviation.withdrawn'
  | 'deviation.superseded'
  | 'deviation.assessment_started'
  | 'deviation.chain_restarted'
  | 'deviation.cost_set'
  | 'deviation.cost_read'
  | 'deviation.cost_refused'
  | 'subcontract_variation.created'
  | 'subcontract_variation.updated'
  | 'subcontract_variation.withdrawn'
  | 'subcontract_variation.submitted'
  | 'subcontract_variation.recalled';

const recordTypeOf = (action: VariationAuditAction) => {
  if (action.startsWith('approval_policy')) return 'contract';
  if (action.startsWith('subcontract_variation')) return 'subcontract_variation';
  return action.startsWith('deviation.') ? 'deviation' : 'variation';
};

export interface RecordedChange {
  readonly id: string;
  readonly projectId: string;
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
    stated: { readonly before?: object; readonly after?: object } = {},
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: recordTypeOf(action),
      recordId,
      ...(stated.before === undefined ? {} : { before: stated.before }),
      after: {
        projectId: caller.projectId,
        participantId: caller.participantId,
        ...stated.after,
      },
    });
  }

  /**
   * The status that follows a step of the chain. The engine's own entry names who decided; this one
   * is the system carrying it to the register.
   */
  async followed(tx: TenantTransaction, row: RecordedChange): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'system',
      action: 'variation.status_changed',
      recordType: 'variation',
      recordId: row.id,
      after: { projectId: row.projectId, status: row.status },
    });
    await this.announce(tx, row, { type: 'system' });
  }

  /** The status of a deviation that follows a step of its chain. It has no event of its own. */
  async deviationFollowed(tx: TenantTransaction, row: RecordedChange): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'system',
      action: 'deviation.status_changed',
      recordType: 'deviation',
      recordId: row.id,
      after: { projectId: row.projectId, status: row.status },
    });
  }

  /**
   * The status of a subcontract variation that follows its step. It is announced to nobody: an
   * event would reach readers who may not know that the record exists.
   */
  async subcontractFollowed(
    tx: TenantTransaction,
    row: RecordedChange & { readonly contractId: string },
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'system',
      action: 'subcontract_variation.status_changed',
      recordType: 'subcontract_variation',
      recordId: row.id,
      after: { projectId: row.projectId, contractId: row.contractId, status: row.status },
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
    await this.announce(tx, row, { type: 'user', id: caller.principal.userId });
  }

  private async announce(
    tx: TenantTransaction,
    row: RecordedChange,
    actor: Parameters<Outbox['emit']>[2]['actor'],
  ): Promise<void> {
    await this.outbox.emit(tx, variationChangedV1, {
      aggregateId: row.id,
      aggregateVersion: row.rowVersion,
      projectId: row.projectId,
      actor,
      payload: { variation_id: row.id, status: row.status as VariationStatus },
    });
  }
}
