/**
 * Recording a penalty from its notice, saying where it stands, and typing its amount (design
 * §2.6.4, L-061). The amount goes to a grant-protected row and into nothing else: no event, no
 * audit entry, no error.
 */
import { randomUUID } from 'node:crypto';
import {
  authorityPenaltyRecordedV1,
  type AuthorityPenaltyAmountInput,
  type AuthorityPenaltyCreate,
  type AuthorityPenaltyStatusChange,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { RecordGrantService } from '../../../platform/grants/index.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { amountParties, type ProjectParty } from '../domain/penalty-parties.js';
import { visitNotOpen } from '../inspections/inspection.errors.js';
import type { AuthorityVisitRepository, VisitRow } from '../inspections/inspection.repository.js';
import type { Caller } from '../register/authority.access.js';
import { forbidden, referenceInvalid, requirementNotFound } from '../register/authority.errors.js';
import { PENALTY_AMOUNT_RECORD_TYPE } from './penalties.schema.js';
import { mayRecordAmount, mayRecordPenalty, takesPenalty } from './penalty.access.js';
import { infectedNotice, inTheFuture, penaltyRescinded } from './penalty.errors.js';
import type { AuthorityPenaltyRepository, PenaltyRow } from './penalty.repository.js';

export const PENALTY_SERIES = 'APN';

export interface PenaltyDependencies {
  readonly penalties: AuthorityPenaltyRepository;
  readonly visits: AuthorityVisitRepository;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly clock: Clock;
}

export class AuthorityPenaltyService {
  constructor(private readonly deps: PenaltyDependencies) {}

  async create(
    tx: TenantTransaction,
    caller: Caller,
    inspectionId: string,
    input: AuthorityPenaltyCreate,
  ): Promise<string> {
    const { penalties, numbering, moneyGuard, audit, outbox } = this.deps;
    const { projectId, principal } = caller;
    // Locked: two filings at once must not both find one notice unclaimed.
    const visit = await this.visit(tx, projectId, inspectionId, { lock: true });
    if (!mayRecordPenalty(caller, visit)) throw forbidden();
    if (!takesPenalty(visit)) throw visitNotOpen();
    if (input.issuedOn > dubaiDateOf(this.deps.clock.now())) throw inTheFuture('issuedOn');
    moneyGuard.checkAll({ cause: input.cause, legalBasisText: input.legalBasisText });
    const parties = await penalties.parties(tx, projectId);
    assertTakesPart(parties, input.issuedToOrgId, 'issuedToOrgId');
    assertTakesPart(parties, input.responsibleOrgId, 'responsibleOrgId');
    await this.assertNotice(tx, projectId, inspectionId, input);

    const id = randomUUID();
    const number = await numbering.allocateNumber(tx, { projectId, series: PENALTY_SERIES });
    await penalties.insert(tx, {
      id,
      tenantId: principal.tenantId,
      projectId,
      ref: number.formatted,
      seq: number.value,
      inspectionId,
      kind: input.kind,
      issuedOn: input.issuedOn,
      issuedToOrgId: input.issuedToOrgId,
      responsibleOrgId: input.responsibleOrgId,
      cause: input.cause,
      legalBasisText: input.legalBasisText ?? null,
      effectFrom: input.effectFrom ?? null,
      effectTo: input.effectTo ?? null,
      noticeAttachmentId: input.noticeAttachmentId,
      updatedBy: principal.userId,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_penalty.recorded',
      recordType: 'authority_penalty',
      recordId: id,
      after: { inspectionId, kind: input.kind, issuedToOrgId: input.issuedToOrgId },
    });
    await outbox.emit(tx, authorityPenaltyRecordedV1, {
      aggregateId: id,
      aggregateVersion: 1,
      projectId,
      actor: { type: 'user', id: principal.userId },
      payload: {
        inspection_id: inspectionId,
        issued_to_org_id: input.issuedToOrgId,
        kind: input.kind,
        effect_from: input.effectFrom ?? null,
        effect_to: input.effectTo ?? null,
      },
    });
    return id;
  }

  async changeStatus(
    tx: TenantTransaction,
    caller: Caller,
    change: { readonly id: string; readonly expectedRowVersion: number },
    input: AuthorityPenaltyStatusChange,
  ): Promise<void> {
    const { penalties, moneyGuard, audit } = this.deps;
    const penalty = await this.locked(tx, caller.projectId, change.id);
    const visit = await this.visit(tx, caller.projectId, penalty.inspectionId);
    if (!mayRecordPenalty(caller, visit)) throw forbidden();
    assertRowVersionMatches(change.expectedRowVersion, penalty.rowVersion);
    if (penalty.status === 'rescinded') throw penaltyRescinded();
    moneyGuard.checkAll({ reason: input.reason });
    await penalties.update(
      tx,
      penalty,
      { status: input.status, statusReason: input.reason },
      caller.principal.userId,
    );
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: 'authority_penalty.status_changed',
      recordType: 'authority_penalty',
      recordId: penalty.id,
      before: { status: penalty.status },
      after: { status: input.status },
    });
  }

  /**
   * The first entry grants the row to the client, the host and the penalised company. Every entry
   * moves the penalty's version, so a second person cannot overwrite what they have not seen.
   */
  async recordAmount(
    tx: TenantTransaction,
    caller: Caller,
    change: { readonly id: string; readonly expectedRowVersion: number },
    input: AuthorityPenaltyAmountInput,
  ): Promise<void> {
    const { penalties, audit } = this.deps;
    const { projectId, principal } = caller;
    const penalty = await this.locked(tx, projectId, change.id);
    const visit = await this.visit(tx, projectId, penalty.inspectionId);
    const parties = await penalties.parties(tx, projectId);
    const granted = amountParties(parties, visit.hostOrgId, [penalty.issuedToOrgId]);
    if (!mayRecordAmount(caller, visit, penalty, granted)) throw forbidden();
    const existing = await penalties.amountOf(tx, projectId, penalty.id);
    // An amount is on record and the database does not show it: not theirs to replace (yet).
    if (penalty.amountRecorded && existing === null) throw forbidden();
    assertRowVersionMatches(change.expectedRowVersion, penalty.rowVersion);
    if (input.paidOn !== undefined && input.paidOn > dubaiDateOf(this.deps.clock.now())) {
      throw inTheFuture('paidOn');
    }
    const values = {
      amountMinor: input.amountMinor,
      currency: input.currency,
      receiptNo: input.receiptNo ?? null,
      paidOn: input.paidOn ?? null,
      updatedBy: principal.userId,
    };
    if (existing === null) await this.addAmount(tx, caller, penalty, values, granted);
    else await penalties.updateAmount(tx, existing, values);
    await penalties.update(tx, penalty, { amountRecorded: true }, principal.userId);
    // The audit log is read more widely than the amount: it names the penalty only.
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_penalty.amount_recorded',
      recordType: 'authority_penalty',
      recordId: penalty.id,
      after: { corrected: existing !== null },
    });
  }

  private async addAmount(
    tx: TenantTransaction,
    caller: Caller,
    penalty: PenaltyRow,
    values: {
      amountMinor: number;
      currency: string;
      receiptNo: string | null;
      paidOn: string | null;
      updatedBy: string;
    },
    granted: readonly string[],
  ): Promise<void> {
    const { penalties, grants } = this.deps;
    const { projectId, principal } = caller;
    const id = randomUUID();
    await penalties.insertAmount(tx, {
      ...values,
      id,
      tenantId: principal.tenantId,
      projectId,
      penaltyId: penalty.id,
    });
    const actor = { userId: principal.userId };
    const record = { recordType: PENALTY_AMOUNT_RECORD_TYPE, recordId: id };
    // The writer first: only the originator grants the others.
    await grants.grant(tx, actor, { ...record, orgId: principal.orgId, grantRole: 'originator' });
    for (const orgId of granted) {
      if (orgId === principal.orgId) continue;
      await grants.grant(tx, actor, { ...record, orgId, grantRole: 'copy' });
    }
  }

  private async assertNotice(
    tx: TenantTransaction,
    projectId: string,
    inspectionId: string,
    input: AuthorityPenaltyCreate,
  ): Promise<void> {
    const { penalties } = this.deps;
    const file = await penalties.noticeFile(tx, projectId, input.noticeAttachmentId);
    if (file?.status === 'infected') throw infectedNotice();
    if (file?.inspectionId !== inspectionId || file.status !== 'clean') {
      throw referenceInvalid('noticeAttachmentId');
    }
    // A notice states an amount: one that names two companies would show each the other's.
    const cited = await penalties.citing(tx, projectId, input.noticeAttachmentId);
    if (cited.some((one) => one.issuedToOrgId !== input.issuedToOrgId)) {
      throw referenceInvalid('noticeAttachmentId');
    }
  }

  private async visit(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<VisitRow> {
    const visit = await this.deps.visits.find(tx, projectId, id, options);
    if (visit === null) throw requirementNotFound();
    return visit;
  }

  private async locked(tx: TenantTransaction, projectId: string, id: string): Promise<PenaltyRow> {
    const penalty = await this.deps.penalties.lock(tx, projectId, id);
    if (penalty === null) throw requirementNotFound();
    return penalty;
  }
}

function assertTakesPart(parties: readonly ProjectParty[], orgId: string, field: string): void {
  if (!parties.some((party) => party.organisationId === orgId)) throw referenceInvalid(field);
}
