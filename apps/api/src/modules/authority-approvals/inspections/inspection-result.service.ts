/** Records what the authority said: the result, its report and its comments as actions. */
import type { AuthorityActionInput, AuthorityVisitResultRequest } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { CastingWindowService } from '../casting/casting-window.service.js';
import { nextStatus, resultGaps, type VisitStatus } from '../domain/inspection.js';
import type { Caller } from '../register/authority.access.js';
import type { AuthorityWaiverService } from '../register/authority-waiver.service.js';
import { forbidden, referenceInvalid, requirementNotFound } from '../register/authority.errors.js';
import type { ActionRuns } from './action-workflow/action.runs.js';
import { mayRecord } from './inspection.access.js';
import { reportRequired, resultIncomplete, visitNotOpen } from './inspection.errors.js';
import { type AuthorityVisitRepository, VISIT_RECORD_TYPE } from './inspection.repository.js';
import type { Versioned } from './inspection-visit.service.js';

export interface ResultDependencies {
  readonly waivers: Pick<AuthorityWaiverService, 'judged'>;
  readonly castingWindows: Pick<CastingWindowService, 'resultRecorded'>;
  readonly visits: AuthorityVisitRepository;
  readonly runs: Pick<ActionRuns, 'start'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class AuthorityResultService {
  constructor(private readonly deps: ResultDependencies) {}

  async record(
    tx: TenantTransaction,
    caller: Caller,
    change: Versioned & { readonly actor: ActorContext },
    input: AuthorityVisitResultRequest,
  ): Promise<void> {
    const { visits, audit, clock } = this.deps;
    const { principal, projectId } = caller;
    const visit = await visits.find(tx, projectId, change.id, { lock: true });
    if (visit === null) throw requirementNotFound();
    if (!mayRecord(caller, visit)) throw forbidden();
    assertRowVersionMatches(change.expectedRowVersion, visit.rowVersion);
    const status = visit.status as VisitStatus;
    const next = nextStatus(status, 'record_result');
    if (next === null) throw visitNotOpen();
    const gaps = resultGaps(status, input.result, {
      hasReport: input.reportAttachmentId !== undefined,
      reason: input.reason ?? null,
      actionCount: input.actions.length,
    });
    if (gaps.includes('report')) throw reportRequired();
    if (gaps.length > 0) throw resultIncomplete(gaps);
    this.assertNoAmounts(input);
    await this.assertReport(tx, caller, visit.id, input.reportAttachmentId);

    const recordedAt = clock.now();
    await visits.update(
      tx,
      visit.id,
      {
        status: next,
        result: input.result,
        resultReason: input.reason ?? null,
        resultRecordedAt: recordedAt,
        resultRecordedBy: principal.userId,
        authorityReference: input.authorityReference ?? null,
        reportAttachmentId: input.reportAttachmentId ?? null,
      },
      principal.userId,
    );
    if (visit.requirementId !== null && input.result !== 'not_held') {
      await this.deps.waivers.judged(tx, projectId, visit.requirementId, {
        failed: input.result === 'failed' || input.result === 'violation_recorded',
        actorId: principal.userId,
      });
    }
    await this.deps.castingWindows.resultRecorded(tx, caller, visit, {
      result: input.result,
      at: recordedAt,
    });
    for (const [index, action] of input.actions.entries()) {
      await this.raise(tx, caller, visit.id, change.actor, action, index);
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_inspection.result_recorded',
      recordType: VISIT_RECORD_TYPE,
      recordId: visit.id,
      after: { result: input.result, actionCount: input.actions.length },
    });
  }

  private assertNoAmounts(input: AuthorityVisitResultRequest): void {
    this.deps.moneyGuard.checkAll({
      reason: input.reason,
      authorityReference: input.authorityReference,
      ...Object.fromEntries(input.actions.map((action, i) => [`actions.${i}.text`, action.text])),
    });
  }

  private async assertReport(
    tx: TenantTransaction,
    caller: Caller,
    visitId: string,
    attachmentId: string | undefined,
  ): Promise<void> {
    if (attachmentId === undefined) return;
    const scan = await this.deps.visits.fileOf(tx, caller.projectId, visitId, attachmentId);
    if (scan !== 'quarantined' && scan !== 'clean') throw referenceInvalid('reportAttachmentId');
  }

  private async raise(
    tx: TenantTransaction,
    caller: Caller,
    visitId: string,
    actor: ActorContext,
    input: AuthorityActionInput,
    index: number,
  ): Promise<void> {
    const { visits, runs } = this.deps;
    const { projectId, principal } = caller;
    const { assignedOrgId, assignedUserId } = input;
    if (!(await visits.isOnProject(tx, projectId, assignedOrgId, assignedUserId))) {
      const field = assignedUserId === undefined ? 'assignedOrgId' : 'assignedUserId';
      throw referenceInvalid(`actions.${index}.${field}`);
    }
    const id = randomUUID();
    await visits.insertAction(tx, {
      id,
      tenantId: principal.tenantId,
      projectId,
      inspectionId: visitId,
      ownerOrgId: principal.orgId,
      text: input.text,
      language: input.language,
      severity: input.severity,
      assignedOrgId,
      assignedUserId: assignedUserId ?? null,
      dueOn: input.dueOn,
      updatedBy: principal.userId,
    });
    await runs.start(tx, { actionId: id, actor });
  }
}
