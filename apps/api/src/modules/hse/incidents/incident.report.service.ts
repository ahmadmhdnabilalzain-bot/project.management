/** Reporting an incident: the event and one anonymous case per injured person, in one write. */
import { randomUUID } from 'node:crypto';
import { containsPersonalIdentifier, type ReportIncident } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import { may, mayAnywhere } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden, referenceInvalid } from '../hse.errors.js';
import { identifierInText, occurredInFuture } from './incident.errors.js';
import type { IncidentRepository } from './incident.repository.js';

export const INCIDENT_SERIES = 'INC';

export interface ReportDependencies {
  readonly repository: IncidentRepository;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class IncidentReportService {
  constructor(private readonly deps: ReportDependencies) {}

  /** Asked before a stored answer is replayed, and before anything the body names is read. */
  assertMayReport({ principal, projectId }: Caller): void {
    if (!mayAnywhere(principal, projectId, 'incident:create')) throw hseForbidden();
  }

  async report(tx: TenantTransaction, caller: Caller, input: ReportIncident): Promise<string> {
    const { principal, projectId } = caller;
    const { repository, numbering, moneyGuard, clock } = this.deps;
    const locationPath = await repository.locationPath(tx, projectId, input.locationNodeId);
    if (locationPath === null) throw referenceInvalid('locationNodeId');
    if (
      !may(principal, projectId, 'incident:create', { ownerOrgId: principal.orgId, locationPath })
    ) {
      throw hseForbidden();
    }
    if (
      input.wbsNodeId !== undefined &&
      !(await repository.isWbsNode(tx, projectId, input.wbsNodeId))
    ) {
      throw referenceInvalid('wbsNodeId');
    }
    const now = clock.now();
    const occurredAt = new Date(input.occurredAt);
    if (occurredAt > now) throw occurredInFuture();
    const texts = {
      summary: input.summary,
      sharedSummary: input.sharedSummary,
      reportedOnBehalfOf: input.reportedOnBehalfOf,
    };
    for (const [field, text] of Object.entries(texts)) {
      if (text !== undefined && containsPersonalIdentifier(text)) throw identifierInText(field);
    }
    moneyGuard.checkAll(texts);

    const id = randomUUID();
    const owner = { tenantId: principal.tenantId, projectId };
    const cases = [];
    for (const [index, injured] of input.injured.entries()) {
      const participant = await repository.participantOf(tx, projectId, injured.employerOrgId);
      if (participant === null) throw referenceInvalid(`injured.${String(index)}.employerOrgId`);
      cases.push({
        ...owner,
        id: randomUUID(),
        incidentId: id,
        caseNo: index + 1,
        employerParticipantId: participant,
        employerOrgId: injured.employerOrgId,
      });
    }
    const { formatted: ref } = await numbering.allocateNumber(tx, {
      projectId,
      series: INCIDENT_SERIES,
    });
    await repository.insert(
      tx,
      {
        ...owner,
        id,
        ref,
        reportedKind: input.reportedKind,
        potentialSeverity: input.potentialSeverity,
        occurredAt,
        reportedAt: now,
        reportedBy: principal.userId,
        ownerOrgId: principal.orgId,
        reportedOnBehalfOf: input.reportedOnBehalfOf,
        locationNodeId: input.locationNodeId,
        wbsNodeId: input.wbsNodeId,
        summary: input.summary,
        sharedSummary: input.sharedSummary,
        summaryLanguage: input.summaryLanguage,
        workStopped: input.workStopped,
        personsInjured: cases.length,
        updatedBy: principal.userId,
        updatedAt: now,
      },
      cases,
    );
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'incident.reported',
      recordType: 'incident',
      recordId: id,
      after: { ref, reportedKind: input.reportedKind, personsInjured: cases.length },
    });
    return id;
  }
}
