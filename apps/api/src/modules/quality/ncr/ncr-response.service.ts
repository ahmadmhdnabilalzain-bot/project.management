/** What the answering company does: acknowledge, explain, put right, ask for the check. */
import { NCR_MIN_NARRATIVE, type NcrResponseRequest } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { referenceInvalid } from '../inspections/inspection.errors.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { QualityNumbering } from '../quality.numbering.js';
import { ensureNcrChain, NCR_CAPA_TEMPLATE_KEY } from './ncr-chain.js';
import { type NcrChange, NCR_RECORD_TYPE, type NcrWrites } from './ncr.changes.js';
import { ncrNotAccepted, ncrNotAcknowledged, ncrNotIssued, rcaIncomplete } from './ncr.errors.js';
import type { NcrRepository, StoredNcr } from './ncr.repository.js';

export interface NcrResponseDependencies {
  readonly repository: NcrRepository;
  readonly writes: NcrWrites;
  readonly inspections: Pick<InspectionRepository, 'find'>;
  readonly numbering: QualityNumbering;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

export class NcrResponseService {
  constructor(private readonly deps: NcrResponseDependencies) {}

  async acknowledge(tx: TenantTransaction, change: NcrChange): Promise<void> {
    const { writes } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'responder',
      permission: 'ncr:respond',
      from: ['issued'],
      otherwise: ncrNotIssued,
    });
    await writes.touch(tx, change.caller, ncr.id, { status: 'acknowledged' });
    await writes.record(tx, change.caller, ncr.id, 'ncr.acknowledged');
  }

  async respond(
    tx: TenantTransaction,
    change: NcrChange & { readonly actor: ActorContext },
    input: NcrResponseRequest,
  ): Promise<void> {
    const { writes, repository, numbering, moneyGuard, clock } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'responder',
      permission: 'ncr:respond',
      from: ['acknowledged'],
      otherwise: ncrNotAcknowledged,
    });
    if (input.rootCauseNarrative.trim().length < NCR_MIN_NARRATIVE) throw rcaIncomplete();
    moneyGuard.checkAll({
      rootCauseNarrative: input.rootCauseNarrative,
      correctiveAction: input.correctiveAction,
      preventiveAction: input.preventiveAction,
    });
    const { projectId, principal } = change.caller;
    const cycleNo = (await repository.responses(tx, ncr.id)).length + 1;
    const { formatted: capaRef } = await numbering.allocate(tx, projectId, 'capa');
    await repository.insertResponse(tx, {
      ...input,
      id: randomUUID(),
      tenantId: principal.tenantId,
      projectId,
      ncrId: ncr.id,
      cycleNo,
      capaRef,
      submittedBy: principal.userId,
      submittedOrgId: principal.orgId,
      submittedAt: clock.now(),
    });
    // Before the engine: it asks who may accept, which reads the report's state.
    await writes.touch(tx, change.caller, ncr.id, { status: 'rca_proposed' });
    const instanceId = await this.sendForAcceptance(tx, change.actor, ncr);
    await writes.touch(tx, change.caller, ncr.id, { workflowInstanceId: instanceId });
    await writes.record(tx, change.caller, ncr.id, 'ncr.action_proposed', { cycleNo, capaRef });
  }

  async rectified(tx: TenantTransaction, change: NcrChange, note: string): Promise<void> {
    const { writes, moneyGuard, clock } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'responder',
      permission: 'ncr:respond',
      from: ['accepted'],
      otherwise: ncrNotAccepted,
    });
    moneyGuard.checkAll({ note });
    await writes.touch(tx, change.caller, ncr.id, {
      status: 'rectified',
      rectifiedAt: clock.now(),
      rectificationNote: note,
    });
    await writes.record(tx, change.caller, ncr.id, 'ncr.rectified');
  }

  /**
   * Names the request that checks the work again: one the answering company sent after it reported
   * the defect put right, at the report's place or inside it. A rejected one can be replaced.
   */
  async linkReinspection(
    tx: TenantTransaction,
    change: NcrChange,
    requestId: string,
  ): Promise<void> {
    const { writes } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'responder',
      permission: 'ncr:respond',
      from: ['rectified', 're_inspection'],
      otherwise: ncrNotAccepted,
    });
    await this.assertChecksAgain(tx, ncr, requestId);
    await writes.touch(tx, change.caller, ncr.id, {
      status: 're_inspection',
      reinspectionRequestId: requestId,
    });
    await writes.record(tx, change.caller, ncr.id, 'ncr.reinspection_linked', { requestId });
  }

  private async assertChecksAgain(
    tx: TenantTransaction,
    ncr: StoredNcr,
    requestId: string,
  ): Promise<void> {
    const request = await this.deps.inspections.find(tx, requestId);
    const place = ncr.locationPath;
    const isThere =
      place !== null &&
      (request?.locationPath === place || request?.locationPath?.startsWith(`${place}/`) === true);
    const isSent =
      request !== null &&
      request.counterpartOrgId !== null &&
      request.status !== 'draft' &&
      request.status !== 'cancelled';
    const isNewer =
      ncr.rectifiedAt !== null && request !== null && request.createdAt >= ncr.rectifiedAt;
    // A check of other work says nothing about this defect.
    const isSameWork =
      request?.disciplineCode.toUpperCase() === ncr.disciplineCode.toUpperCase() &&
      (ncr.wbsNodeId === null || request.wbsNodeId === ncr.wbsNodeId);
    if (
      request?.projectId !== ncr.projectId ||
      request.ownerOrgId !== ncr.respondingOrgId ||
      !(isThere && isSent && isNewer && isSameWork)
    ) {
      throw referenceInvalid('inspectionRequestId');
    }
  }

  /** The first answer starts an instance; after a return the same one opens its next cycle. */
  private async sendForAcceptance(
    tx: TenantTransaction,
    actor: ActorContext,
    ncr: StoredNcr,
  ): Promise<string> {
    const { engine } = this.deps;
    const round = {
      actor,
      factsPublic: { ncrId: ncr.id, reviewerOrg: ncr.reviewerOrgId },
      extraConstraints: [{ stepKey: 'acceptCapa', actorNot: ['instance.submitter'] }],
    };
    if (ncr.workflowInstanceId !== null) {
      await engine.resubmit(tx, { ...round, instanceId: ncr.workflowInstanceId });
      return ncr.workflowInstanceId;
    }
    await ensureNcrChain(tx, ncr.tenantId);
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: NCR_RECORD_TYPE, id: ncr.id },
      templateKey: NCR_CAPA_TEMPLATE_KEY,
    });
    return snapshot.state.id;
  }
}
