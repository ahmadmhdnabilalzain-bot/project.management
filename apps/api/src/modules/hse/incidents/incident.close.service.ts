/** Work started again, and closing (design `04-hse-incidents.md` §4.2 and §5.2). */
import type { CauseKind, InvestigationLevel, WorkResumed } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { hseForbidden } from '../hse.errors.js';
import { type ActionState, closeBlocker, isOwnWork, missingCauses } from './domain/followup.js';
import { closeBlocked, sentOutOfRange, stageNotAllowed } from './incident.errors.js';
import type { IncidentFollowupRepository } from './incident.followup.repository.js';
import { guardTexts, handled } from './incident.guard.js';
import { type FollowupCommand, isSeriousIncident } from './incident.investigation.service.js';
import type { IncidentNoticeRepository } from './incident.notice.repository.js';
import type { IncidentReads } from './incident.read.js';
import type { IncidentRepository, FoundIncident } from './incident.repository.js';

export interface CloseDependencies {
  readonly reads: IncidentReads;
  readonly incidents: Pick<IncidentRepository, 'lock' | 'wasClassed' | 'change'>;
  readonly followup: IncidentFollowupRepository;
  readonly notices: Pick<IncidentNoticeRepository, 'list'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class IncidentCloseService {
  constructor(private readonly deps: CloseDependencies) {}

  async resumeWork(
    tx: TenantTransaction,
    command: FollowupCommand,
    input: WorkResumed,
  ): Promise<void> {
    const { caller, incidentId } = command;
    // The main contractor holds the site: it alone lets the work start again.
    if (caller.principal.partyTypeId !== 'main_contractor') throw hseForbidden();
    const incident = await handled(tx, this.deps, caller, incidentId, 'incident:resume_work');
    if (!incident.workStopped || incident.workResumedAt !== null) {
      throw stageNotAllowed('No work is stopped for this incident.');
    }
    assertRowVersionMatches(command.expectedRowVersion, incident.rowVersion);
    const resumedAt = new Date(input.resumedAt);
    if (resumedAt < incident.occurredAt || resumedAt > this.deps.clock.now()) {
      throw sentOutOfRange();
    }
    guardTexts(this.deps.moneyGuard, { note: input.note });
    await this.save(tx, command, incident, 'incident.work_resumed', {
      workResumedAt: resumedAt,
      workResumedBy: caller.principal.userId,
      workResumedNote: input.note,
    });
  }

  async close(tx: TenantTransaction, command: FollowupCommand): Promise<void> {
    const { caller, incidentId } = command;
    const { principal } = caller;
    const incident = await handled(tx, this.deps, caller, incidentId, 'incident:close');
    assertRowVersionMatches(command.expectedRowVersion, incident.rowVersion);
    const investigation = await this.deps.followup.investigation(tx, incidentId);
    const serious = await isSeriousIncident(tx, this.deps.incidents, incident);
    if (serious && investigation !== null && isOwnWork(investigation, principal.userId)) {
      throw hseForbidden();
    }
    const blocker = await this.blocker(tx, incident, serious);
    if (blocker !== null) throw closeBlocked(blocker);
    await this.save(tx, command, incident, 'incident.closed', {
      status: 'closed',
      closedAt: this.deps.clock.now(),
      closedBy: principal.userId,
    });
  }

  private async blocker(tx: TenantTransaction, incident: FoundIncident, serious: boolean) {
    const investigation = await this.deps.followup.investigation(tx, incident.id);
    const level: InvestigationLevel = serious ? 'full' : 'basic';
    const causes = investigation
      ? await this.deps.followup.causes(tx, investigation.id)
      : ([] as const);
    const notices = await this.deps.notices.list(tx, incident.id);
    const actions = await this.deps.followup.actions(tx, incident.id);
    return closeBlocker({
      pendingNotices: notices.filter((one) => one.status === 'pending').length,
      workStopped: incident.workStopped,
      workResumed: incident.workResumedAt !== null,
      investigationAccepted: investigation?.status === 'accepted',
      missingCauses: missingCauses(
        level,
        incident.class ?? '',
        causes.map((one) => one.kind as CauseKind),
      ).length,
      level,
      actions: actions as readonly ActionState[],
    });
  }

  private async save(
    tx: TenantTransaction,
    { caller, expectedRowVersion }: FollowupCommand,
    incident: FoundIncident,
    action: string,
    values: Parameters<IncidentRepository['change']>[3],
  ): Promise<void> {
    const { userId } = caller.principal;
    const saved = await this.deps.incidents.change(tx, incident.id, expectedRowVersion, {
      ...values,
      updatedBy: userId,
      updatedAt: this.deps.clock.now(),
    });
    if (!saved) throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action,
      recordType: 'incident',
      recordId: incident.id,
    });
  }
}
