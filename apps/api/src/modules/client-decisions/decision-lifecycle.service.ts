/**
 * What the company that asks does with its decision after the draft: send it, withdraw it, replace
 * it (design §3.2). Each runs in the caller's transaction, under the decision's row lock, and moves
 * the record and its approval together.
 */
import { randomUUID } from 'node:crypto';
import type { SupersedeDecisionRequest } from '@pm/contracts';
import { and, eq, ne } from 'drizzle-orm';
import {
  clientDecisionOptions,
  clientDecisions,
  grtAttachments,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type { WorkflowEngineService } from '../platform/workflow/index.js';
import { DECISION_TEMPLATE_KEY, ensureDecisionChain } from './decision-chain.js';
import type { DecisionSteps } from './decision-steps.js';
import {
  alreadySuperseded,
  fileNotReady,
  notAllowed,
  notFound,
  notOpen,
} from './decision.errors.js';
import { typedDueDate } from './decision.due-date.js';
import type { Decision } from './decision.model.js';
import { assertReadable } from './decision.references.js';
import type { DecisionRepository } from './decision.repository.js';
import { decisionReaders } from './decision.readers.js';
import { oversightOf } from './decision.oversight.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';
import type { DecisionService, DecisionTarget, DecisionWithParts } from './decision.service.js';
import { sentNow } from './decision.sent-version.js';
import { assertSubmittable } from './decision.submit-rules.js';

const SERIES = 'DEC';

export interface LifecycleDependencies {
  readonly steps: DecisionSteps;
  readonly decisions: Pick<DecisionService, 'visible' | 'withParts' | 'record'>;
  readonly repository: DecisionRepository;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit' | 'systemWithdraw'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly clock: { now(): Date };
}

export class DecisionLifecycle {
  constructor(private readonly dependencies: LifecycleDependencies) {}

  /** A draft goes out, or a returned decision goes out again. */
  async submit(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
  ): Promise<DecisionWithParts> {
    const { engine, numbering } = this.dependencies;
    const before = await this.dependencies.steps.locked(tx, target, expectedRowVersion);
    if (!target.access.maySubmit(before)) throw notAllowed();
    if (before.status !== 'draft' && before.status !== 'returned') throw notOpen();
    await this.assertComplete(tx, target, before);
    const again = before.status === 'returned';
    const ref =
      before.ref ??
      (await numbering.allocateNumber(tx, { projectId: target.projectId, series: SERIES }))
        .formatted;
    await this.share(tx, target, before);
    await this.dependencies.steps.write(tx, target, before.id, {
      status: 'open',
      ref,
      // Why it came back is answered by sending it again.
      decisionNote: null,
      decisionNoteLang: null,
    });
    const actor = await this.dependencies.steps.actorOf(tx, target);
    const factsPublic = { decisionId: before.id, addressedOrg: before.addressedOrgId };
    let instanceId = before.workflowInstanceId;
    let cycle: number;
    if (again && instanceId !== null) {
      ({ cycle } = (await engine.resubmit(tx, { actor, instanceId, factsPublic })).state);
    } else {
      await ensureDecisionChain(tx, target.caller.tenantId);
      const { state } = await engine.submit(tx, {
        actor,
        factsPublic,
        record: { type: DECISION_RECORD_TYPE, id: before.id },
        templateKey: DECISION_TEMPLATE_KEY,
      });
      ({ id: instanceId, cycle } = state);
    }
    await this.dependencies.steps.write(tx, target, before.id, {
      workflowInstanceId: instanceId,
      workflowCycle: cycle,
      sentContent: await sentNow(tx, this.dependencies.repository, before),
    });
    await this.replace(tx, target, before);
    return this.finish(tx, target, before, again ? 'resubmitted' : 'submitted');
  }

  async withdraw(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion: number,
    reason: string,
  ): Promise<DecisionWithParts> {
    const before = await this.dependencies.steps.locked(tx, target, expectedRowVersion);
    if (!target.access.mayWithdraw(before)) throw notAllowed();
    if (!['draft', 'open', 'returned'].includes(before.status)) throw notOpen();
    await this.dependencies.steps.write(tx, target, before.id, {
      status: 'withdrawn',
      questionOpenSince: null,
      decisionNote: reason,
      decisionNoteLang: before.lang,
    });
    if (before.workflowInstanceId !== null) {
      await this.dependencies.engine.systemWithdraw(tx, {
        instanceId: before.workflowInstanceId,
        reasonCode: 'cancelled',
      });
    }
    await this.unreplace(tx, target, before);
    return this.finish(tx, target, before, 'withdrawn', reason);
  }

  /** A new draft with the same question; the old one is marked when the new one is sent. */
  async supersede(
    tx: TenantTransaction,
    target: DecisionTarget,
    body: SupersedeDecisionRequest,
  ): Promise<DecisionWithParts> {
    const { repository, grants, clock, decisions } = this.dependencies;
    const old = await this.dependencies.steps.locked(tx, target);
    if (!target.access.maySupersede(old)) throw notAllowed();
    if (old.status !== 'decided') throw notOpen();
    if (old.supersededByDecisionId !== null) throw alreadySuperseded();
    const { caller, projectId } = target;
    const [party] = await repository.partiesOf(tx, projectId, caller.orgId);
    if (party === undefined) throw notAllowed();
    const id = randomUUID();
    const now = clock.now();
    await tx.insert(clientDecisions).values({
      ...draftOf(old),
      id,
      supersedesDecisionId: old.id,
      raisedByParticipantId: party.participantId,
      ...typedDueDate(body.dueDate),
      dueReasonCode: body.dueReasonCode,
      createdBy: caller.userId,
      updatedBy: caller.userId,
      createdAt: now,
      updatedAt: now,
    });
    await grants.grant(
      tx,
      { userId: caller.userId },
      {
        recordType: DECISION_RECORD_TYPE,
        recordId: id,
        orgId: caller.orgId,
        grantRole: 'originator',
      },
    );
    const options = await repository.options(tx, old.id);
    if (options.length > 0) {
      await tx.insert(clientDecisionOptions).values(
        options.map(({ id: _old, createdAt: _at, ...option }) => ({
          ...option,
          decisionId: id,
          createdBy: caller.userId,
          updatedBy: caller.userId,
        })),
      );
    }
    const created = await decisions.visible(tx, projectId, target.access, id);
    await this.dependencies.steps.history(tx, target, created, 'created');
    await decisions.record(tx, caller, 'client_decision.superseding', null, created);
    return decisions.withParts(tx, created);
  }

  private async assertComplete(
    tx: TenantTransaction,
    { principal, projectId }: DecisionTarget,
    decision: Decision,
  ): Promise<void> {
    const { repository } = this.dependencies;
    assertSubmittable({
      decision,
      options: await repository.options(tx, decision.id),
      addresseeParts: await repository.partiesOf(tx, projectId, decision.addressedOrgId),
    });
    await this.assertFilesReady(tx, decision.id);
    if (decision.sourceRefId !== null) {
      await assertReadable(tx, principal, projectId, decision.sourceKind, decision.sourceRefId);
    }
  }

  /**
   * Every file on the decision goes out with it: each passed its check, and was given its role,
   * which is where the uploader declares that it holds no price.
   */
  private async assertFilesReady(tx: TenantTransaction, decisionId: string): Promise<void> {
    const files = await tx
      .select({ id: grtAttachments.id, status: grtAttachments.status })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.recordType, DECISION_RECORD_TYPE),
          eq(grtAttachments.recordId, decisionId),
          ne(grtAttachments.status, 'deleted'),
        ),
      );
    const placed = await this.dependencies.repository.files(tx, decisionId);
    const roled = new Set(placed.map((file) => file.attachmentId));
    if (files.some((file) => file.status !== 'clean' || !roled.has(file.id))) throw fileNotReady();
  }

  /** Those of design §2.9 read it from now on. Only the company asked may answer. */
  private async share(
    tx: TenantTransaction,
    { caller, projectId }: DecisionTarget,
    decision: Decision,
  ): Promise<void> {
    const readers = decisionReaders(
      decision,
      await oversightOf(tx, this.dependencies.repository, projectId, decision),
    );
    for (const [orgId, grantRole] of readers) {
      await this.dependencies.grants.grant(
        tx,
        { userId: caller.userId },
        { recordType: DECISION_RECORD_TYPE, recordId: decision.id, orgId, grantRole },
      );
    }
  }

  /** The decision this one replaces says so from the moment this one is sent. */
  private async replace(
    tx: TenantTransaction,
    target: DecisionTarget,
    decision: Decision,
  ): Promise<void> {
    if (decision.supersedesDecisionId === null || decision.status !== 'draft') return;
    await this.dependencies.repository.lock(tx, decision.supersedesDecisionId);
    const old = await this.dependencies.repository.findById(tx, decision.supersedesDecisionId);
    if (old === null) throw notFound();
    if (old.supersededByDecisionId !== null) throw alreadySuperseded();
    await this.dependencies.steps.write(tx, target, old.id, {
      supersededByDecisionId: decision.id,
    });
    await this.dependencies.steps.history(tx, target, old, 'superseded');
  }

  /** A withdrawn replacement replaces nothing: the decided one stands, and may be replaced. */
  private async unreplace(
    tx: TenantTransaction,
    target: DecisionTarget,
    withdrawn: Decision,
  ): Promise<void> {
    const { repository, decisions } = this.dependencies;
    const oldId = withdrawn.supersedesDecisionId;
    if (oldId === null) return;
    await repository.lock(tx, oldId);
    const old = await repository.findById(tx, oldId);
    if (old?.supersededByDecisionId !== withdrawn.id) return;
    await this.dependencies.steps.write(tx, target, oldId, { supersededByDecisionId: null });
    await decisions.record(tx, target.caller, 'client_decision.replacement_withdrawn', old, old);
  }

  /** The history line, the audit entry and the log line of a step the asking company took. */
  private async finish(
    tx: TenantTransaction,
    target: DecisionTarget,
    before: Decision,
    kind: 'submitted' | 'resubmitted' | 'withdrawn',
    reason?: string,
  ): Promise<DecisionWithParts> {
    await this.dependencies.steps.history(tx, target, before, kind);
    return this.dependencies.steps.recorded(tx, target, before, `client_decision.${kind}`, reason);
  }
}

/** What a replacement takes over from the decision it replaces: the question, never the answer. */
function draftOf(old: Decision) {
  return {
    tenantId: old.tenantId,
    projectId: old.projectId,
    ownerOrgId: old.ownerOrgId,
    titleEn: old.titleEn,
    titleAr: old.titleAr,
    category: old.category,
    responseKind: old.responseKind,
    description: old.description,
    lang: old.lang,
    sourceKind: old.sourceKind,
    sourceRefId: old.sourceRefId,
    affectedOrgId: old.affectedOrgId,
    addressedOrgId: old.addressedOrgId,
    wbsNodeId: old.wbsNodeId,
    locationNodeId: old.locationNodeId,
    disciplineCode: old.disciplineCode,
    leadTimeWorkingDays: old.leadTimeWorkingDays,
    effectAreas: old.effectAreas,
    criticalToHandover: old.criticalToHandover,
    slipDaysPerDayLate: old.slipDaysPerDayLate,
    hasCostIfLate: old.hasCostIfLate,
    lateEffectText: old.lateEffectText,
    lateEffectLang: old.lateEffectLang,
  };
}
