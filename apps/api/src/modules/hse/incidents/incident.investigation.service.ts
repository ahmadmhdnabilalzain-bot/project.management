/**
 * The investigation (design `04-hse-incidents.md` §3.7 and §4.2): a person takes it, writes the
 * causes, submits, and for a serious class somebody else accepts it.
 */
import type {
  IncidentCause,
  IncidentClass,
  Investigation,
  InvestigationLevel,
  ReviewInvestigation,
  SetCauses,
} from '@pm/contracts';
import type { Permission, Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { randomUUID } from 'node:crypto';
import type { Caller } from '../hse.commands.js';
import { hseForbidden } from '../hse.errors.js';
import { isSerious } from './domain/classification.js';
import {
  INVESTIGATION_DAYS,
  isOwnWork,
  missingCauses,
  SERIOUS_CLASSES,
} from './domain/followup.js';
import { assertHandles } from './incident.access.js';
import { causesIncomplete, reasonRequired, stageNotAllowed } from './incident.errors.js';
import type {
  IncidentFollowupRepository,
  InvestigationRow,
} from './incident.followup.repository.js';
import { guardTexts, handled } from './incident.guard.js';
import type { IncidentReads } from './incident.read.js';
import type { IncidentRepository, FoundIncident } from './incident.repository.js';

export interface InvestigationDependencies {
  readonly reads: IncidentReads;
  readonly incidents: Pick<IncidentRepository, 'lock' | 'wasClassed' | 'change'>;
  readonly followup: IncidentFollowupRepository;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface FollowupCommand {
  readonly caller: Caller;
  readonly incidentId: string;
  readonly expectedRowVersion: number;
}

/** Whether the incident is, or ever was, one that needs the full treatment. */
export async function isSeriousIncident(
  tx: TenantTransaction,
  incidents: Pick<IncidentRepository, 'wasClassed'>,
  incident: FoundIncident,
): Promise<boolean> {
  return (
    (incident.class !== null && isSerious(incident.class as IncidentClass)) ||
    (await incidents.wasClassed(tx, incident.id, SERIOUS_CLASSES))
  );
}

export class IncidentInvestigationService {
  constructor(private readonly deps: InvestigationDependencies) {}

  async read(tx: TenantTransaction, caller: Caller, incidentId: string): Promise<Investigation> {
    const incident = await this.deps.reads.visible(tx, caller, incidentId);
    assertHandles(caller.principal, incident, 'incident:view');
    return this.view(tx, incidentId);
  }

  async start(tx: TenantTransaction, command: FollowupCommand): Promise<Investigation> {
    const { caller, incidentId, expectedRowVersion } = command;
    const { principal } = caller;
    const incident = await this.take(tx, command, 'incident:investigate');
    if (incident.status !== 'classified') {
      throw stageNotAllowed('Only a classified incident starts an investigation.');
    }
    assertRowVersionMatches(expectedRowVersion, incident.rowVersion);
    const now = this.deps.clock.now();
    const level: InvestigationLevel = (await isSeriousIncident(tx, this.deps.incidents, incident))
      ? 'full'
      : 'basic';
    // There is one investigation for an incident: the database says so too.
    await this.deps.followup.startInvestigation(tx, {
      id: randomUUID(),
      tenantId: principal.tenantId,
      projectId: caller.projectId,
      incidentId,
      investigatorUserId: principal.userId,
      investigatorOrgId: principal.orgId,
      level,
      dueOn: addDays(dubaiDateOf(now), INVESTIGATION_DAYS[level]),
      createdAt: now,
      updatedAt: now,
    });
    await this.move(tx, incident, principal, 'investigating', now);
    await this.record(tx, principal, 'incident.investigation_started', incidentId);
    return this.view(tx, incidentId);
  }

  async setCauses(
    tx: TenantTransaction,
    command: FollowupCommand,
    input: SetCauses,
  ): Promise<Investigation> {
    const investigation = await this.open(tx, command, 'incident:investigate', 'in_progress');
    const texts = input.causes.map((one, at) => [`causes.${String(at)}.statement`, one.statement]);
    guardTexts(this.deps.moneyGuard, Object.fromEntries(texts) as Record<string, string>);
    await this.deps.followup.replaceCauses(
      tx,
      investigation.id,
      input.causes.map((one: IncidentCause, position) => ({
        ...one,
        tenantId: command.caller.principal.tenantId,
        projectId: command.caller.projectId,
        investigationId: investigation.id,
        position,
      })),
    );
    const { userId } = command.caller.principal;
    await this.save(tx, command, investigation, {
      method: input.method,
      contributorIds: [...new Set([...investigation.contributorIds, userId])],
    });
    await this.record(
      tx,
      command.caller.principal,
      'incident.investigation_causes_written',
      command.incidentId,
    );
    return this.view(tx, command.incidentId);
  }

  async submit(tx: TenantTransaction, command: FollowupCommand): Promise<Investigation> {
    const { principal } = command.caller;
    const investigation = await this.open(tx, command, 'incident:investigate', 'in_progress');
    const incident = await this.deps.reads.visible(tx, command.caller, command.incidentId);
    const level = (await isSeriousIncident(tx, this.deps.incidents, incident))
      ? 'full'
      : (investigation.level as InvestigationLevel);
    const causes = await this.deps.followup.causes(tx, investigation.id);
    const missing = missingCauses(
      level,
      incident.class ?? '',
      causes.map((one) => one.kind as IncidentCause['kind']),
    );
    if (missing.length > 0) throw causesIncomplete(missing);
    await this.save(tx, command, investigation, {
      level,
      status: 'submitted',
      submittedAt: this.deps.clock.now(),
      submittedBy: principal.userId,
      // Kept for good: a return and a reopening both write `submittedBy` again.
      contributorIds: [...new Set([...investigation.contributorIds, principal.userId])],
      returnedReason: null,
    });
    await this.record(tx, principal, 'incident.investigation_submitted', command.incidentId);
    return this.view(tx, command.incidentId);
  }

  async review(
    tx: TenantTransaction,
    command: FollowupCommand,
    input: ReviewInvestigation,
  ): Promise<Investigation> {
    const { principal } = command.caller;
    const investigation = await this.open(tx, command, 'incident:close', 'submitted');
    const incident = await this.deps.reads.visible(tx, command.caller, command.incidentId);
    if (
      isOwnWork(investigation, principal.userId) &&
      (await isSeriousIncident(tx, this.deps.incidents, incident))
    ) {
      throw hseForbidden();
    }
    const now = this.deps.clock.now();
    if (input.decision === 'returned') {
      if (input.reason === undefined) throw reasonRequired();
      guardTexts(this.deps.moneyGuard, { reason: input.reason });
      await this.save(tx, command, investigation, {
        status: 'in_progress',
        returnedReason: input.reason,
      });
    } else {
      await this.save(tx, command, investigation, {
        status: 'accepted',
        acceptedAt: now,
        acceptedBy: principal.userId,
      });
      await this.move(tx, incident, principal, 'actions_open', now);
    }
    await this.record(
      tx,
      principal,
      `incident.investigation_${input.decision}`,
      command.incidentId,
    );
    return this.view(tx, command.incidentId);
  }

  private take(tx: TenantTransaction, command: FollowupCommand, permission: Permission) {
    return handled(tx, this.deps, command.caller, command.incidentId, permission);
  }

  /** The investigation at the stage the step needs, at the version the caller read. */
  private async open(
    tx: TenantTransaction,
    command: FollowupCommand,
    permission: Permission,
    status: 'in_progress' | 'submitted',
  ): Promise<InvestigationRow> {
    await this.take(tx, command, permission);
    const row = await this.deps.followup.investigation(tx, command.incidentId);
    if (row?.status !== status) {
      throw stageNotAllowed(
        status === 'submitted'
          ? 'Nothing is waiting for a review.'
          : 'No investigation is open for writing.',
      );
    }
    assertRowVersionMatches(command.expectedRowVersion, row.rowVersion);
    return row;
  }

  private async save(
    tx: TenantTransaction,
    { expectedRowVersion }: FollowupCommand,
    row: InvestigationRow,
    values: Partial<InvestigationRow>,
  ): Promise<void> {
    const saved = await this.deps.followup.changeInvestigation(tx, row.id, expectedRowVersion, {
      ...values,
      updatedAt: this.deps.clock.now(),
    });
    if (!saved) throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
  }

  private async move(
    tx: TenantTransaction,
    incident: FoundIncident,
    principal: Principal,
    status: 'investigating' | 'actions_open',
    now: Date,
  ): Promise<void> {
    await this.deps.incidents.change(tx, incident.id, incident.rowVersion, {
      status,
      updatedBy: principal.userId,
      updatedAt: now,
    });
  }

  private async record(
    tx: TenantTransaction,
    principal: Principal,
    action: string,
    incidentId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'incident',
      recordId: incidentId,
    });
  }

  private async view(tx: TenantTransaction, incidentId: string): Promise<Investigation> {
    const row = await this.deps.followup.investigation(tx, incidentId);
    if (row === null) return { investigation: null, causes: [] };
    const causes = await this.deps.followup.causes(tx, row.id);
    return {
      investigation: {
        investigatorUserId: row.investigatorUserId,
        investigatorOrgId: row.investigatorOrgId,
        level: row.level as InvestigationLevel,
        dueOn: row.dueOn,
        method: row.method as NonNullable<Investigation['investigation']>['method'],
        status: row.status as NonNullable<Investigation['investigation']>['status'],
        submittedAt: row.submittedAt?.toISOString() ?? null,
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        returnedReason: row.returnedReason,
        rowVersion: row.rowVersion,
      },
      causes: causes.map((one) => ({
        kind: one.kind as IncidentCause['kind'],
        category: one.category as IncidentCause['category'],
        statement: one.statement,
      })),
    };
  }
}
