/** Writing a plan, sending it, putting it to use and closing it (design `docs/design/04-itp.md`). */
import type { ItpStatus, WriteItpRequest } from '@pm/contracts';
import { decide, type Permission } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext, WorkflowEngineService } from '../../platform/workflow/index.js';
import { anywhereResource } from '../inspections/inspection.access.js';
import { referenceInvalid } from '../inspections/inspection.errors.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { HoldPointRepository } from '../inspections/hold-point.repository.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import type { QualityNumbering } from '../quality.numbering.js';
import { ensureItpChain, ITP_APPROVAL_STEP, ITP_APPROVAL_TEMPLATE_KEY } from './itp-chain.js';
import { mayActOnItp } from './itp.access.js';
import {
  holdPointUnreleased,
  itpForbidden,
  itpIncomplete,
  itpNotActive,
  itpNotApproved,
  itpNotDraft,
  noApprover,
} from './itp.errors.js';
import type { ItpReads } from './itp.read.js';
import type { ItpChanges, ItpRepository, ItpRow } from './itp.repository.js';
import { ITP_RECORD_TYPE } from './itp.workflow.js';

/** A change names the plan, the version read and who asks. */
export interface ItpChange {
  readonly caller: Caller;
  readonly id: string;
  readonly expectedRowVersion: number;
}

interface Rule {
  readonly permission: Permission;
  readonly from: ItpStatus;
  /** What a plan in another state answers. */
  readonly otherwise: () => DomainError;
}

export interface ItpServiceDependencies {
  readonly repository: ItpRepository;
  readonly reads: ItpReads;
  readonly wbs: Pick<InspectionRepository, 'isWbsNode'>;
  readonly holdPoints: Pick<HoldPointRepository, 'releasedAt'>;
  readonly reviewers: Pick<InspectionReviewers, 'consultant'>;
  readonly numbering: QualityNumbering;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

/** The free text of one point, each field under its own path: the guard bounds one value. */
function pointTexts(
  point: WriteItpRequest['points'][number],
  index: number,
): [string, string | undefined][] {
  const at = `points[${String(index)}]`;
  const items = point.checklist.flatMap((item, position): [string, string][] => [
    [`${at}.checklist[${String(position)}].textEn`, item.textEn],
    [`${at}.checklist[${String(position)}].textAr`, item.textAr],
  ]);
  return [[`${at}.title`, point.title], [`${at}.criteria`, point.criteria], ...items];
}

export class ItpService {
  constructor(private readonly deps: ItpServiceDependencies) {}

  /**
   * Whether the caller may write a plan anywhere: asked before a stored answer is replayed. The
   * role table gives `itp:create` to contractors only.
   */
  assertMayCreate({ principal, projectId }: Caller): void {
    const resource = anywhereResource(principal, projectId, 'itp:create');
    if (decide({ principal, permission: 'itp:create', resource }).effect !== 'allow') {
      throw itpForbidden();
    }
  }

  async create(tx: TenantTransaction, caller: Caller, input: WriteItpRequest): Promise<string> {
    this.assertMayCreate(caller);
    const { principal, projectId } = caller;
    await this.assertWritable(tx, caller, 'itp:create', input);
    const { repository, numbering, clock } = this.deps;
    const { points, ...fields } = input;
    const plan = { id: randomUUID(), tenantId: principal.tenantId, projectId };
    const { formatted: ref } = await numbering.allocate(tx, projectId, 'itp');
    const at = clock.now();
    await repository.insert(tx, {
      ...fields,
      ...plan,
      ref,
      ownerOrgId: principal.orgId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: at,
      updatedAt: at,
    });
    await repository.replacePoints(tx, plan, points);
    await this.record(tx, caller, plan.id, 'itp.created', { ref });
    return plan.id;
  }

  async edit(tx: TenantTransaction, change: ItpChange, input: WriteItpRequest): Promise<void> {
    const plan = await this.held(tx, change, {
      permission: 'itp:edit',
      from: 'draft',
      otherwise: itpNotDraft,
    });
    await this.assertWritable(tx, change.caller, 'itp:edit', input);
    const { points, ...fields } = input;
    // The draft is rewritten whole: a field left out is a field removed.
    await this.touch(tx, change.caller, plan.id, {
      ...fields,
      specClause: fields.specClause ?? null,
    });
    await this.deps.repository.replacePoints(tx, plan, points);
    await this.record(tx, change.caller, plan.id, 'itp.edited');
  }

  /** Sends a draft, the first time or again after a return, to the lead consultant. */
  async submit(tx: TenantTransaction, change: ItpChange, actor: ActorContext): Promise<void> {
    const plan = await this.held(tx, change, {
      permission: 'itp:submit',
      from: 'draft',
      otherwise: itpNotDraft,
    });
    const { repository, reviewers, clock } = this.deps;
    const points = await repository.points(tx, plan.id);
    if (points.length === 0 || points.some((point) => point.criteria === null)) {
      throw itpIncomplete();
    }
    // Asked at every send: the consultant may have been replaced since the plan came back.
    const reviewerOrgId = await reviewers.consultant(tx, change.caller.projectId);
    if (reviewerOrgId === null) throw noApprover();
    // Before the engine: it asks who may approve, which reads the plan's state.
    await this.touch(tx, change.caller, plan.id, {
      status: 'submitted',
      reviewerOrgId,
      submittedAt: plan.submittedAt ?? clock.now(),
      returnReason: null,
    });
    const instanceId = await this.sendForApproval(tx, actor, { ...plan, reviewerOrgId });
    await this.touch(tx, change.caller, plan.id, { workflowInstanceId: instanceId });
    await this.record(tx, change.caller, plan.id, 'itp.submitted');
  }

  async activate(tx: TenantTransaction, change: ItpChange): Promise<void> {
    const plan = await this.held(tx, change, {
      permission: 'itp:submit',
      from: 'approved',
      otherwise: itpNotApproved,
    });
    await this.touch(tx, change.caller, plan.id, {
      status: 'active',
      activatedAt: this.deps.clock.now(),
    });
    await this.record(tx, change.caller, plan.id, 'itp.activated');
  }

  async close(tx: TenantTransaction, change: ItpChange): Promise<void> {
    const plan = await this.held(tx, change, {
      permission: 'itp:submit',
      from: 'active',
      otherwise: itpNotActive,
    });
    const points = await this.deps.repository.points(tx, plan.id);
    for (const point of points.filter((one) => one.pointType === 'hold')) {
      if ((await this.deps.holdPoints.releasedAt(tx, point.id)) === null) {
        throw holdPointUnreleased();
      }
    }
    await this.touch(tx, change.caller, plan.id, {
      status: 'closed',
      closedAt: this.deps.clock.now(),
    });
    await this.record(tx, change.caller, plan.id, 'itp.closed');
  }

  /** The plan, locked, once the caller's company, right, the version and its state allow the act. */
  private async held(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: ItpChange,
    rule: Rule,
  ): Promise<ItpRow> {
    const plan = await this.deps.reads.visible(tx, caller, id, { lock: 'update' });
    const { principal, projectId } = caller;
    const theirs = plan.ownerOrgId === principal.orgId;
    if (!theirs || !mayActOnItp(principal, projectId, rule.permission, plan)) {
      throw itpForbidden();
    }
    assertRowVersionMatches(expectedRowVersion, plan.rowVersion);
    if (plan.status !== rule.from) throw rule.otherwise();
    return plan;
  }

  /** What a draft names must be the project's own, inside the writer's trades, and free of money. */
  private async assertWritable(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    permission: 'itp:create' | 'itp:edit',
    input: WriteItpRequest,
  ): Promise<void> {
    const record = {
      ownerOrgId: principal.orgId,
      disciplineCode: input.disciplineCode,
      createdBy: principal.userId,
    };
    if (!mayActOnItp(principal, projectId, permission, record)) throw itpForbidden();
    if (!(await this.deps.wbs.isWbsNode(tx, projectId, input.wbsNodeId))) {
      throw referenceInvalid('wbsNodeId');
    }
    this.deps.moneyGuard.checkAll({
      title: input.title,
      specClause: input.specClause,
      ...Object.fromEntries(input.points.flatMap(pointTexts)),
    });
  }

  private async sendForApproval(
    tx: TenantTransaction,
    actor: ActorContext,
    plan: ItpRow & { readonly reviewerOrgId: string },
  ): Promise<string> {
    const { engine } = this.deps;
    const round = {
      actor,
      factsPublic: { itpId: plan.id, reviewerOrg: plan.reviewerOrgId },
      extraConstraints: [{ stepKey: ITP_APPROVAL_STEP, actorNot: ['instance.submitter'] }],
    };
    if (plan.workflowInstanceId !== null) {
      await engine.resubmit(tx, { ...round, instanceId: plan.workflowInstanceId });
      return plan.workflowInstanceId;
    }
    await ensureItpChain(tx, plan.tenantId);
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: ITP_RECORD_TYPE, id: plan.id },
      templateKey: ITP_APPROVAL_TEMPLATE_KEY,
    });
    return snapshot.state.id;
  }

  private touch(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    changes: ItpChanges,
  ): Promise<void> {
    return this.deps.repository.update(tx, id, {
      ...changes,
      updatedBy: principal.userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  private record(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>> = {},
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: ITP_RECORD_TYPE,
      recordId: id,
      after,
    });
  }
}
