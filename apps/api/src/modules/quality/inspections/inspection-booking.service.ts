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
import { may } from './inspection.access.js';
import type { HoldPointRepository, PlanPoint } from './hold-point.repository.js';
import { ensureInspectionChain, WIR_STEP, WIR_TEMPLATE_KEY } from './inspection-chain.js';
import {
  alreadyDecided,
  checklistIncomplete,
  inspectionForbidden,
  noInspector,
  notBookable,
  noticeNotMet,
  predecessorUnreleased,
  referenceInvalid,
  notEditable,
  openCommentActions,
  slotInvalid,
} from './inspection.errors.js';
import type { Caller, InspectionReads } from './inspection.read.js';
import type { InspectionRepository, SlotRow, StoredRequest } from './inspection.repository.js';
import type { InspectionReviewers } from './inspection.reviewers.js';
import { type Change, INSPECTION_RECORD_TYPE } from './inspection.service.js';
import type { InspectionStatus } from '@pm/contracts';

const MS_PER_HOUR = 3_600_000;

export interface BookingDependencies {
  readonly repository: InspectionRepository;
  readonly reads: InspectionReads;
  readonly holdPoints: HoldPointRepository;
  readonly reviewers: InspectionReviewers;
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
    const point = await this.planPoint(tx, projectId, request);
    if (point !== null) {
      if (point.planStatus !== 'active') throw referenceInvalid('itpPointId');
      // A work package can be moved in the tree while the request is a draft.
      if (!(await this.deps.holdPoints.covers(tx, point, request.wbsNodeId))) {
        throw referenceInvalid('wbsNodeId');
      }
      if (await this.deps.holdPoints.blockedBefore(tx, point)) throw predecessorUnreleased();
      this.assertNotice(point, startsAt);
    }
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
    const instanceId = await this.startRound(tx, change.actor, request, {
      inspectionId: request.id,
      consultantOrg: counterpartOrgId,
      isHoldPoint: point?.pointType === 'hold',
    });
    await repository.update(tx, request.id, {
      workflowInstanceId: instanceId,
      updatedBy: principal.userId,
      updatedAt: at,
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
    // The notice the plan asks for binds whoever asks for a time, not the inspector's answer.
    if (input.action === 'request') {
      const point = await this.planPoint(tx, change.caller.projectId, request);
      if (point !== null) this.assertNotice(point, times.startsAt);
    }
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
    await this.touch(tx, change.caller, request.id, { status: 'cancelled' });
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
    factsPublic: Readonly<Record<string, string | boolean>>,
  ): Promise<string> {
    const { engine } = this.deps;
    const round = {
      actor,
      factsPublic,
      extraConstraints: Object.values(WIR_STEP).map((stepKey) => ({
        stepKey,
        actorNot: ['instance.submitter'],
      })),
    };
    if (request.workflowInstanceId !== null) {
      const { state } = await engine.get(tx, request.workflowInstanceId);
      if (state.status === 'awaiting_resubmission') {
        await engine.resubmit(tx, { ...round, instanceId: state.id });
        return state.id;
      }
    }
    await ensureInspectionChain(tx, request.tenantId);
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: INSPECTION_RECORD_TYPE, id: request.id },
      templateKey: WIR_TEMPLATE_KEY,
      ...(request.workflowInstanceId === null
        ? {}
        : { previousInstanceId: request.workflowInstanceId }),
    });
    return snapshot.state.id;
  }

  private async planPoint(
    tx: TenantTransaction,
    projectId: string,
    request: StoredRequest,
  ): Promise<PlanPoint | null> {
    if (request.itpPointId === null) return null;
    const point = await this.deps.holdPoints.point(tx, projectId, request.itpPointId, {
      lock: true,
    });
    if (point === null) throw referenceInvalid('itpPointId');
    return point;
  }

  /** The tenant's calendar holds working days, not hours: notice hours are clock hours. */
  private assertNotice(point: PlanPoint, startsAt: Date): void {
    const earliest = this.deps.clock.now().getTime() + point.noticeHours * MS_PER_HOUR;
    if (startsAt.getTime() < earliest) throw noticeNotMet(point.noticeHours);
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
    { principal }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: INSPECTION_RECORD_TYPE,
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
