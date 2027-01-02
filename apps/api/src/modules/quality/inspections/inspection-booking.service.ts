/** Sending a request, agreeing a time and cancelling (design 04 §3.1, L-041). */
import type { InspectionSlotRequest, SubmitInspectionRequest } from '@pm/contracts';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import {
  bookingAllows,
  isCancellable,
  isValidSlot,
  unanswered,
  type BookingSide,
} from './domain/rules.js';
import { may, recordTypeOf } from './inspection.access.js';
import { ensureInspectionChain, templateKeyOf } from './inspection-chain.js';
import {
  alreadyDecided,
  checklistIncomplete,
  inspectionForbidden,
  noInspector,
  notBookable,
  notEditable,
  openCommentActions,
  slotInvalid,
} from './inspection.errors.js';
import type { InspectionFiles } from './inspection.files.js';
import type { Caller, InspectionReads } from './inspection.read.js';
import type { InspectionRepository, SlotRow, StoredRequest } from './inspection.repository.js';
import type { InspectionReviewers } from './inspection.reviewers.js';
import type { Change } from './inspection.service.js';
import type { InspectionStatus } from '@pm/contracts';

export interface BookingDependencies {
  readonly repository: InspectionRepository;
  readonly reads: InspectionReads;
  readonly reviewers: InspectionReviewers;
  readonly files: Pick<InspectionFiles, 'share'>;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit' | 'systemWithdraw' | 'get'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface ActingChange extends Change {
  readonly actor: ActorContext;
}

export class InspectionBookingService {
  constructor(private readonly deps: BookingDependencies) {}

  async submit(
    tx: TenantTransaction,
    change: ActingChange,
    input: SubmitInspectionRequest,
  ): Promise<void> {
    const { repository, reviewers, clock } = this.deps;
    const { principal, projectId } = change.caller;
    const request = await this.held(tx, change);
    if (
      principal.orgId !== request.ownerOrgId ||
      !may(principal, projectId, 'wir:submit', request)
    ) {
      throw inspectionForbidden();
    }
    if (request.status !== 'draft') throw notEditable();
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (!isValidSlot(startsAt, endsAt, clock.now())) throw slotInvalid();
    const attempt = await repository.attempt(tx, request);
    const missing = unanswered(
      (await repository.items(tx, attempt.id)).map((item) => ({
        itemKey: item.itemKey,
        mandatory: item.mandatory,
        answer: item.requesterAnswer as 'unanswered',
      })),
    );
    if (missing.length > 0) throw checklistIncomplete(missing);
    if (await repository.hasOpenActions(tx, request)) throw openCommentActions();
    const counterpartOrgId = await reviewers.consultant(tx, projectId);
    if (counterpartOrgId === null) throw noInspector();
    const at = clock.now();
    await repository.updateAttempt(tx, attempt.id, {
      submittedBy: principal.userId,
      submittedAt: at,
      sentNoItpReason: request.noItpReason,
    });
    // Before the engine: it asks who may inspect, which reads the company and the state.
    await this.touch(tx, change.caller, request.id, { counterpartOrgId, status: 'submitted' });
    const instanceId = await this.startRound(tx, change.actor, request, counterpartOrgId);
    await repository.update(tx, request.id, {
      workflowInstanceId: instanceId,
      updatedBy: principal.userId,
      updatedAt: at,
    });
    await this.deps.files.share(tx, principal, {
      attemptId: attempt.id,
      projectId,
      inspectorOrgId: counterpartOrgId,
      kind: request.kind,
    });
    await this.addSlot(tx, change.caller, request, attempt.id, {
      kind: 'requested',
      startsAt,
      endsAt,
    });
    await this.record(tx, change.caller, request.id, 'wir.submitted', {
      attemptNo: request.currentAttemptNo,
    });
  }

  async book(tx: TenantTransaction, change: Change, input: InspectionSlotRequest): Promise<void> {
    const { repository, clock } = this.deps;
    const request = await this.held(tx, change);
    if (request.status !== 'submitted') throw notBookable();
    const attempt = await repository.attempt(tx, request);
    const latest = (await repository.slots(tx, attempt.id)).at(-1);
    const side = bookingAllows(input.action, latest && asSlot(latest));
    if (side === null || latest === undefined) throw notBookable();
    this.assertSide(change.caller, request, side, attempt.submittedBy);
    const times =
      input.action === 'propose' || input.action === 'request'
        ? { startsAt: new Date(input.startsAt), endsAt: new Date(input.endsAt) }
        : { startsAt: latest.startsAt, endsAt: latest.endsAt };
    if (!isValidSlot(times.startsAt, times.endsAt, clock.now())) throw slotInvalid();
    const kind = (
      {
        accept: 'accepted',
        confirm: 'confirmed',
        propose: 'proposed',
        request: 'requested',
      } as const
    )[input.action];
    await this.addSlot(tx, change.caller, request, attempt.id, { kind, ...times });
    const agreed = kind === 'accepted' || kind === 'confirmed';
    await this.touch(tx, change.caller, request.id, agreed ? { status: 'scheduled' } : {});
    await this.record(tx, change.caller, request.id, `wir.slot_${kind}`, {});
  }

  async cancel(tx: TenantTransaction, change: Change, reason: string): Promise<void> {
    const { principal, projectId } = change.caller;
    const request = await this.held(tx, change);
    if (principal.orgId !== request.ownerOrgId || !may(principal, projectId, 'wir:edit', request)) {
      throw inspectionForbidden();
    }
    if (!isCancellable(request.status as InspectionStatus)) throw alreadyDecided();
    this.deps.moneyGuard.checkAll({ reason });
    await this.touch(tx, change.caller, request.id, {
      status: 'cancelled',
      cancelReason: reason,
    });
    if (request.workflowInstanceId !== null) {
      const { state } = await this.deps.engine.get(tx, request.workflowInstanceId);
      if (state.status !== 'closed') {
        await this.deps.engine.systemWithdraw(tx, {
          instanceId: request.workflowInstanceId,
          reasonCode: 'cancelled',
        });
      }
    }
    await this.record(tx, change.caller, request.id, 'wir.cancelled', {});
  }

  /** The first submit starts an instance; after a return the same one opens its next cycle. */
  private async startRound(
    tx: TenantTransaction,
    actor: ActorContext,
    request: StoredRequest,
    counterpartOrgId: string,
  ): Promise<string> {
    const { engine } = this.deps;
    const factsPublic = { inspectionId: request.id, consultantOrg: counterpartOrgId };
    const round = {
      actor,
      factsPublic,
      extraConstraints: [{ stepKey: 'inspect', actorNot: ['instance.submitter'] }],
    };
    if (request.workflowInstanceId !== null) {
      const { state } = await engine.get(tx, request.workflowInstanceId);
      if (state.status === 'awaiting_resubmission') {
        await engine.resubmit(tx, { ...round, instanceId: state.id });
        return state.id;
      }
    }
    await ensureInspectionChain(tx, request.tenantId, request.kind);
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: recordTypeOf(request.kind), id: request.id },
      templateKey: templateKeyOf(request.kind),
      ...(request.workflowInstanceId === null
        ? {}
        : { previousInstanceId: request.workflowInstanceId }),
    });
    return snapshot.state.id;
  }

  private assertSide(
    { principal, projectId }: Caller,
    request: StoredRequest,
    side: BookingSide,
    submittedBy: string | null,
  ): void {
    const isRight =
      side === 'requester'
        ? principal.orgId === request.ownerOrgId && may(principal, projectId, 'wir:edit', request)
        : principal.orgId === request.counterpartOrgId &&
          principal.userId !== submittedBy &&
          may(principal, projectId, 'wir:inspect', request);
    if (!isRight) throw inspectionForbidden();
  }

  private async held(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: Change,
  ): Promise<StoredRequest> {
    const { request, isInvolved } = await this.deps.reads.visible(tx, caller, id, { lock: true });
    if (!isInvolved) throw inspectionForbidden();
    assertRowVersionMatches(expectedRowVersion, request.rowVersion);
    return request;
  }

  private async addSlot(
    tx: TenantTransaction,
    { principal }: Caller,
    request: StoredRequest,
    attemptId: string,
    slot: { kind: string; startsAt: Date; endsAt: Date },
  ): Promise<void> {
    const seq = (await this.deps.repository.slots(tx, attemptId)).length + 1;
    await this.deps.repository.insertSlot(tx, {
      ...slot,
      tenantId: request.tenantId,
      projectId: request.projectId,
      attemptId,
      seq,
      actorId: principal.userId,
      actorOrgId: principal.orgId,
      at: this.deps.clock.now(),
    });
  }

  private touch(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    changes: Omit<Parameters<InspectionRepository['update']>[2], 'updatedBy' | 'updatedAt'>,
  ): Promise<void> {
    return this.deps.repository.update(tx, id, {
      ...changes,
      updatedBy: principal.userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  private async record(
    tx: TenantTransaction,
    { principal, kind }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: action.replace(/^wir/, recordTypeOf(kind)),
      recordType: recordTypeOf(kind),
      recordId: id,
      after,
    });
  }
}

const asSlot = (row: SlotRow) => ({
  kind: row.kind as 'requested',
  startsAt: row.startsAt,
  endsAt: row.endsAt,
});
