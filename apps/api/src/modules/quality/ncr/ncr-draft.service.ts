/** Writing a report, issuing it and withdrawing it (design 04 §3.3). */
import {
  type CreateNcrRequest,
  type EditNcrRequest,
  ncrIssuedV1,
  type NcrSeverity,
  type NcrSource,
} from '@pm/contracts';
import { decide } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { signingMainContractors } from '../../../platform/parties/acting-main-contractor.js';
import { contractsForParticipant } from '../../contracts/index.js';
import { anywhereResource, visibilityOf } from '../inspections/inspection.access.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { referenceInvalid } from '../inspections/inspection.errors.js';
import type { QualityNumbering } from '../quality.numbering.js';
import { mayOnNcr } from './ncr.access.js';
import type { NcrChange, NcrWrites } from './ncr.changes.js';
import {
  ncrForbidden,
  ncrNotDraft,
  ncrNotIssued,
  noReviewer,
  wirNotRejected,
} from './ncr.errors.js';
import type { NcrRepository, Party, StoredNcr } from './ncr.repository.js';

/** Companies whose work a report can be about. */
const RESPONSIBLE_TYPES: ReadonlySet<string> = new Set([
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
  'supplier',
]);

/** Days to answer, by severity. */
const DAYS_TO_ANSWER: Record<NcrSeverity, number> = { minor: 7, major: 3, critical: 1 };
const DAY_MS = 86_400_000;

export interface NcrDraftDependencies {
  readonly repository: NcrRepository;
  readonly writes: NcrWrites;
  readonly inspections: InspectionRepository;
  readonly reviewers: Pick<InspectionReviewers, 'consultant'>;
  readonly numbering: QualityNumbering;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
}

export class NcrDraftService {
  constructor(private readonly deps: NcrDraftDependencies) {}

  /** Whether the caller may write a report anywhere: asked before a stored answer is replayed. */
  assertMayCreate({ principal, projectId }: Caller): void {
    const resource = anywhereResource(principal, projectId, 'ncr:create');
    if (decide({ principal, permission: 'ncr:create', resource }).effect !== 'allow') {
      throw ncrForbidden();
    }
  }

  async create(tx: TenantTransaction, caller: Caller, input: CreateNcrRequest): Promise<string> {
    const { principal, projectId } = caller;
    const { repository, writes, numbering, clock } = this.deps;
    const { sourceKind, sourceRequestId, ...fields } = input;
    await this.assertWritable(tx, caller, 'ncr:create', fields);
    if (sourceRequestId !== undefined) await this.assertRejected(tx, caller, sourceRequestId);
    const reviewerOrgId =
      principal.partyType === 'consultant'
        ? principal.orgId
        : await this.deps.reviewers.consultant(tx, projectId);
    if (reviewerOrgId === null) throw noReviewer();
    const id = randomUUID();
    const { formatted: ref } = await numbering.allocate(tx, projectId, 'ncr');
    const at = clock.now();
    await repository.insert(tx, {
      ...fields,
      id,
      ref,
      tenantId: principal.tenantId,
      projectId,
      sourceKind,
      sourceRequestId: sourceRequestId ?? null,
      issuerOrgId: principal.orgId,
      reviewerOrgId,
      raisedBy: principal.userId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: at,
      updatedAt: at,
    });
    await writes.record(tx, caller, id, 'ncr.created', { ref });
    return id;
  }

  async edit(tx: TenantTransaction, change: NcrChange, input: EditNcrRequest): Promise<void> {
    const { writes } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'issuer',
      permission: 'ncr:edit',
      from: ['draft'],
      otherwise: ncrNotDraft,
    });
    await this.assertWritable(tx, change.caller, 'ncr:edit', input);
    // The draft is rewritten whole: a field left out is a field removed.
    await writes.touch(tx, change.caller, ncr.id, {
      ...input,
      wbsNodeId: input.wbsNodeId ?? null,
      delayDaysEstimate: input.delayDaysEstimate ?? null,
      respondingOrgId: input.respondingOrgId ?? null,
      affectedWbsNodeId: input.affectedWbsNodeId ?? null,
      affectedLocationNodeId: input.affectedLocationNodeId ?? null,
    });
    await writes.record(tx, change.caller, ncr.id, 'ncr.edited');
  }

  async issue(tx: TenantTransaction, change: NcrChange): Promise<void> {
    const { writes, clock } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'reviewer',
      permission: 'ncr:issue',
      from: ['draft'],
      otherwise: ncrNotDraft,
    });
    const { projectId } = change.caller;
    const party = await this.responsible(tx, projectId, ncr.responsibleOrgId);
    const respondingOrgId = party.signsIn
      ? ncr.responsibleOrgId
      : await this.answering(tx, projectId, ncr);
    const at = clock.now();
    const days = DAYS_TO_ANSWER[ncr.severity as NcrSeverity];
    await writes.touch(tx, change.caller, ncr.id, {
      status: 'issued',
      respondingOrgId,
      issuedAt: at,
      dueAt: new Date(at.getTime() + days * DAY_MS),
      costState: (await this.needsCostDecision(tx, party)) ? 'pending_decision' : 'none',
    });
    await writes.record(tx, change.caller, ncr.id, 'ncr.issued', { severity: ncr.severity });
    await this.announce(tx, change.caller, ncr);
  }

  async withdraw(tx: TenantTransaction, change: NcrChange, reason: string): Promise<void> {
    const { writes, moneyGuard } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'reviewer',
      permission: 'ncr:issue',
      from: ['issued'],
      otherwise: ncrNotIssued,
    });
    moneyGuard.checkAll({ reason });
    await writes.touch(tx, change.caller, ncr.id, { status: 'void', voidReason: reason });
    await writes.record(tx, change.caller, ncr.id, 'ncr.voided');
  }

  /**
   * Who answers for a company without a sign-in: the main contractor the writer named, the writer's
   * own company, or the only one there is. With several and none of these, nobody is picked.
   */
  private async answering(
    tx: TenantTransaction,
    projectId: string,
    ncr: Pick<StoredNcr, 'respondingOrgId' | 'issuerOrgId'>,
  ): Promise<string> {
    const mains = await signingMainContractors(tx, projectId);
    const [only, ...more] = mains;
    if (only === undefined) throw referenceInvalid('responsibleOrgId');
    const chosen = ncr.respondingOrgId ?? mains.find((orgId) => orgId === ncr.issuerOrgId);
    if (chosen !== undefined && mains.includes(chosen)) return chosen;
    if (chosen === undefined && more.length === 0) return only;
    throw referenceInvalid('respondingOrgId');
  }

  /** What a draft names must be the project's own, inside the writer's scope, and free of money. */
  private async assertWritable(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    permission: 'ncr:create' | 'ncr:edit',
    input: EditNcrRequest,
  ): Promise<void> {
    const { inspections, moneyGuard } = this.deps;
    const locationPath = await inspections.locationPath(tx, projectId, input.locationNodeId);
    if (locationPath === null) throw referenceInvalid('locationNodeId');
    const record = {
      issuerOrgId: principal.orgId,
      disciplineCode: input.disciplineCode,
      locationPath,
      raisedBy: principal.userId,
    };
    if (!mayOnNcr(principal, projectId, permission, record)) throw ncrForbidden();
    const affected = input.affectedLocationNodeId;
    if (affected !== undefined && !(await inspections.locationPath(tx, projectId, affected))) {
      throw referenceInvalid('affectedLocationNodeId');
    }
    for (const field of ['wbsNodeId', 'affectedWbsNodeId'] as const) {
      const node = input[field];
      if (node !== undefined && !(await inspections.isWbsNode(tx, projectId, node))) {
        throw referenceInvalid(field);
      }
    }
    const party = await this.responsible(tx, projectId, input.responsibleOrgId);
    const named = input.respondingOrgId;
    if (named !== undefined) {
      const mains = party.signsIn ? [] : await signingMainContractors(tx, projectId);
      if (!mains.includes(named)) throw referenceInvalid('respondingOrgId');
    }
    moneyGuard.checkAll({ category: input.category, description: input.description });
  }

  private async responsible(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<Party> {
    const party = await this.deps.repository.party(tx, projectId, organisationId);
    if (party === null || !RESPONSIBLE_TYPES.has(party.partyType)) {
      throw referenceInvalid('responsibleOrgId');
    }
    return party;
  }

  /** A hidden inspection answers like a missing one, before its state is spoken of. */
  private async assertRejected(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    requestId: string,
  ): Promise<void> {
    const request = await this.deps.inspections.find(tx, requestId);
    if (
      request?.projectId !== projectId ||
      visibilityOf(principal, projectId, request) === 'hidden'
    ) {
      throw referenceInvalid('sourceRequestId');
    }
    if (request.status !== 'rejected') throw wirNotRejected();
  }

  /** R-17: a subcontractor, or a company under contract, may have to pay for the defect. */
  private async needsCostDecision(tx: TenantTransaction, party: Party): Promise<boolean> {
    if (party.partyType.endsWith('subcontractor')) return true;
    const contracts = await contractsForParticipant(tx, {
      participantId: party.participantId,
      role: 'contractor',
    });
    return contracts.status !== 'none';
  }

  private async announce(tx: TenantTransaction, caller: Caller, ncr: StoredNcr): Promise<void> {
    await this.deps.outbox.emit(tx, ncrIssuedV1, {
      aggregateId: ncr.id,
      aggregateVersion: ncr.rowVersion + 1,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: {
        ncr_id: ncr.id,
        severity: ncr.severity as NcrSeverity,
        responsible_org_id: ncr.responsibleOrgId,
        source_kind: ncr.sourceKind as NcrSource,
        source_request_id: ncr.sourceRequestId,
        location_id: ncr.locationNodeId,
        causes_delay: ncr.causesDelay,
      },
    });
  }
}
