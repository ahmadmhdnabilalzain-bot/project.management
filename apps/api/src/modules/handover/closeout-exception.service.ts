/** The ways round the normal path: a waiver, a new due date, and reopening an accepted item. */
import { randomUUID } from 'node:crypto';
import type { CloseoutItemDetail, CloseoutReason, RequestCloseoutDueDate } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { itemContext } from './closeout-item.context.js';
import { describeDetail } from './closeout-item.describe.js';
import * as repository from './closeout-item.repository.js';
import { isEditable, isWaivable, mayWriteItem } from './domain/item-rules.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { noteHandover } from './handover.audit.js';
import {
  dueDateInvalid,
  dueRequestPending,
  handoverForbidden,
  handoverNotFound,
  itemNotEditable,
  itemNotReopenable,
  itemNotWaivable,
  waiverPending,
} from './handover.errors.js';
import { holdCertification } from './handover.gate-lock.js';
import {
  CLOSEOUT_DUE_REQUEST_RECORD_TYPE,
  CLOSEOUT_ITEM_RECORD_TYPE,
  CLOSEOUT_WAIVER_RECORD_TYPE,
  closeoutDueRequest,
  closeoutItem,
  closeoutItemReopening,
  closeoutWaiver,
} from './persistence/schema.js';
import { startDueDateApproval, withdrawPendingDueRequest } from './review/closeout-due-request.js';
import { pendingDueRequest } from './review/closeout-due-request.repository.js';
import type { ReviewEngine } from './review/closeout-review.js';
import { startWaiverApproval } from './review/closeout-waiver.js';
import { pendingWaiver } from './review/closeout-waiver.repository.js';

export interface CloseoutExceptionDependencies {
  readonly access: Pick<HandoverAccess, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly engine: ReviewEngine;
  readonly clock: Clock;
}

export class CloseoutExceptionService {
  constructor(private readonly deps: CloseoutExceptionDependencies) {}

  async requestWaiver(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    input: CloseoutReason,
  ): Promise<CloseoutItemDetail> {
    const item = await this.locked(tx, caller, itemId);
    await this.deps.access.require(tx, caller, 'closeout:create', item);
    const context = await itemContext(tx, caller, this.deps.access, this.deps.clock);
    if (!mayWriteItem(context.viewer, item.ownerOrgId)) throw handoverForbidden();
    if (!isWaivable(item)) throw itemNotWaivable();
    if ((await pendingWaiver(tx, itemId)) !== undefined) throw waiverPending();
    this.deps.moneyGuard.checkAll({ reason: input.reason });

    // Asking to be excused overtakes asking for time: the item may leave the package.
    await withdrawPendingDueRequest(tx, this.deps.engine, itemId, context.now);
    const waiverId = randomUUID();
    const row = {
      id: waiverId,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      itemId,
      reason: input.reason,
      requestedBy: caller.principal.userId,
      requestedOrgId: caller.principal.orgId,
      requestedAt: context.now,
    };
    // The engine reads the waiver while it starts the approval, so the row is written first.
    await tx.insert(closeoutWaiver).values(row);
    const reviewInstanceId = await startWaiverApproval(tx, this.deps.engine, {
      actor: {
        userId: caller.principal.userId,
        organisationId: caller.principal.orgId,
        participantId: caller.participantId,
      },
      tenantId: row.tenantId,
      waiverId,
      itemId,
    });
    await tx
      .update(closeoutWaiver)
      .set({ reviewInstanceId })
      .where(eq(closeoutWaiver.id, waiverId));
    const record = { type: CLOSEOUT_WAIVER_RECORD_TYPE, id: waiverId };
    await noteHandover(this.deps.audit, tx, caller, 'closeout_item.waiver_requested', record, {
      itemId,
    });
    return describeDetail(tx, item, context, this.deps.engine);
  }

  /** The provider does not move its own due date: it asks, and the reviewer answers. */
  async requestDueDate(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    input: RequestCloseoutDueDate,
  ): Promise<CloseoutItemDetail> {
    const item = await this.locked(tx, caller, itemId);
    await this.deps.access.require(tx, caller, 'closeout:submit', item);
    if (caller.principal.orgId !== item.ownerOrgId) throw handoverForbidden();
    if (!isEditable(item.status)) throw itemNotEditable();
    const context = await itemContext(tx, caller, this.deps.access, this.deps.clock);
    const today = dubaiDateOf(context.now).toString();
    if (input.dueOn < today || input.dueOn === item.dueOn) throw dueDateInvalid();
    if ((await pendingWaiver(tx, itemId)) !== undefined) throw waiverPending();
    if ((await pendingDueRequest(tx, itemId)) !== undefined) throw dueRequestPending();
    this.deps.moneyGuard.checkAll({ reason: input.reason });

    const requestId = randomUUID();
    const row = {
      id: requestId,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      itemId,
      dueOn: input.dueOn,
      reason: input.reason,
      requestedBy: caller.principal.userId,
      requestedOrgId: caller.principal.orgId,
      requestedAt: context.now,
    };
    // The engine reads the request while it starts the approval, so the row is written first.
    await tx.insert(closeoutDueRequest).values(row);
    const reviewInstanceId = await startDueDateApproval(tx, this.deps.engine, {
      actor: {
        userId: caller.principal.userId,
        organisationId: caller.principal.orgId,
        participantId: caller.participantId,
      },
      tenantId: row.tenantId,
      requestId,
      itemId,
    });
    await tx
      .update(closeoutDueRequest)
      .set({ reviewInstanceId })
      .where(eq(closeoutDueRequest.id, requestId));
    const record = { type: CLOSEOUT_DUE_REQUEST_RECORD_TYPE, id: requestId };
    await noteHandover(this.deps.audit, tx, caller, 'closeout_item.due_date_requested', record, {
      itemId,
      from: item.dueOn,
      to: input.dueOn,
    });
    return describeDetail(tx, item, context, this.deps.engine);
  }

  async reopen(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    input: CloseoutReason,
  ): Promise<CloseoutItemDetail> {
    await holdCertification(tx, caller);
    const item = await this.locked(tx, caller, itemId);
    await this.deps.access.require(tx, caller, 'closeout:reopen', item);
    const context = await itemContext(tx, caller, this.deps.access, this.deps.clock);
    if (context.viewer.contractorSide) throw handoverForbidden();
    if (item.status !== 'accepted') throw itemNotReopenable();
    this.deps.moneyGuard.checkAll({ reason: input.reason });

    await tx.insert(closeoutItemReopening).values({
      id: randomUUID(),
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      itemId,
      roundNo: item.acceptedRoundNo ?? item.currentRoundNo,
      reason: input.reason,
      reopenedBy: caller.principal.userId,
      reopenedOrgId: caller.principal.orgId,
      reopenedAt: context.now,
    });
    // The next review instance starts with the next submission: there is nothing to review yet.
    await tx
      .update(closeoutItem)
      .set({ status: 'reopened', updatedBy: caller.principal.userId, updatedAt: context.now })
      .where(eq(closeoutItem.id, itemId));
    const record = { type: CLOSEOUT_ITEM_RECORD_TYPE, id: itemId };
    await noteHandover(this.deps.audit, tx, caller, 'closeout_item.reopened', record, {
      roundNo: item.acceptedRoundNo,
    });
    const after = await repository.findItem(tx, itemId);
    if (after === undefined) throw new Error(`Item ${itemId} cannot be read back.`);
    return describeDetail(tx, after, context, this.deps.engine);
  }

  private async locked(tx: TenantTransaction, caller: HandoverCaller, itemId: string) {
    await this.deps.access.require(tx, caller, 'closeout:view');
    const item = await repository.findItem(tx, itemId, { lock: true });
    if (item === undefined) throw handoverNotFound();
    return item;
  }
}
