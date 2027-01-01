/**
 * The one place a permit changes state: the row, its history line, the audit record and the event
 * are written together. The lifecycle commands, the approval steps and the expiry sweep all come
 * through here, so the history explains every status a permit ever had.
 */
import { ptwStatusChangedV1, type PtwStatus, type PtwTypeKey } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';

export const PERMIT_RECORD_TYPE = 'ptw';

export type PermitChanges = Omit<
  Parameters<PermitRepository['update']>[2],
  'status' | 'updatedAt' | 'updatedBy'
>;

export type Cause =
  { readonly kind: 'user'; readonly userId: string } | { readonly kind: 'expiry' };

export interface Move {
  readonly to: PtwStatus;
  readonly cause: Cause;
  readonly at: Date;
  /** The audit action, such as `ptw.issued`. */
  readonly action: string;
  readonly changes?: PermitChanges;
}

export interface TransitionDependencies {
  readonly repository: PermitRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
}

/** The states the event catalogue names: a request and a rejection stay with their company. */
const ANNOUNCED: ReadonlySet<PtwStatus> = new Set([
  'issued',
  'authorised',
  'active',
  'suspended',
  'expired',
  'closed',
]);

export class PermitTransitions {
  constructor(private readonly deps: TransitionDependencies) {}

  async move(tx: TenantTransaction, permit: StoredPermit, move: Move): Promise<void> {
    const { repository, audit, outbox } = this.deps;
    const { to, cause, at, action, changes } = move;
    const byUser = cause.kind === 'user' ? cause.userId : null;
    const rowVersion = await repository.update(tx, permit.id, {
      ...changes,
      status: to,
      updatedBy: byUser,
      updatedAt: at,
    });
    await repository.addHistory(tx, {
      tenantId: permit.tenantId,
      projectId: permit.projectId,
      permitId: permit.id,
      fromStatus: permit.status,
      toStatus: to,
      cause: cause.kind,
      byUser,
      at,
    });
    await audit.record(tx, {
      actorType: cause.kind === 'user' ? 'user' : 'system',
      actorId: byUser,
      action,
      recordType: PERMIT_RECORD_TYPE,
      recordId: permit.id,
      after: { ref: permit.ref, from: permit.status, to },
    });
    if (!ANNOUNCED.has(to)) return;
    await outbox.emit(tx, ptwStatusChangedV1, {
      aggregateId: permit.id,
      aggregateVersion: rowVersion,
      projectId: permit.projectId,
      actor:
        cause.kind === 'user'
          ? { type: 'user', id: cause.userId }
          : { type: 'organisation', id: permit.ownerOrgId },
      payload: {
        ptw_id: permit.id,
        owner_org_id: permit.ownerOrgId,
        type: permit.typeKey as PtwTypeKey,
        status: to,
        location_id: permit.locationNodeId,
        valid_to: (changes?.validTo ?? permit.validTo).toISOString(),
      },
    });
  }
}
