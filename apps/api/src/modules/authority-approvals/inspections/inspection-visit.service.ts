/** Requesting, booking, holding and calling off a visit, and who came to it. */
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { sendVisitNotice } from './visit-notice.js';
import type {
  AuthorityAttendeeInput,
  AuthorityVisitCreate,
  AuthorityVisitSchedule,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { nextStatus, type VisitCommand } from '../domain/inspection.js';
import type { VisitStatus } from '../domain/inspection.js';
import type { Caller } from '../register/authority.access.js';
import { forbidden, referenceInvalid, requirementNotFound } from '../register/authority.errors.js';
import { mayRequest, mayRun, mayReinspect } from './inspection.access.js';
import { reinspectionSources } from './report-state.js';
import {
  actionsOpen,
  periodPassed,
  reinspectionNotAllowed,
  visitNotOpen,
} from './inspection.errors.js';
import {
  type AuthorityVisitRepository,
  type NewVisit,
  VISIT_RECORD_TYPE,
  type VisitRow,
} from './inspection.repository.js';

export const VISIT_SERIES = 'AIN';

export interface VisitDependencies {
  readonly visits: AuthorityVisitRepository;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface Versioned {
  readonly id: string;
  readonly expectedRowVersion: number;
}

type VisitDraft = Omit<NewVisit, 'id' | 'ref' | 'seq' | 'tenantId' | 'chainRootId'> & {
  readonly chainRootId?: string;
};

/** The four columns of a booking. A new booking replaces all of them. */
const slotOf = (input: AuthorityVisitSchedule) => ({
  scheduledStart: input.scheduledStart === undefined ? null : new Date(input.scheduledStart),
  scheduledEnd: input.scheduledEnd === undefined ? null : new Date(input.scheduledEnd),
  windowStart: input.windowStart ?? null,
  windowEnd: input.windowEnd ?? null,
});

export class AuthorityVisitService {
  constructor(private readonly deps: VisitDependencies) {}

  /**
   * Every new visit is filed here. It stays above the other writers: a number is allocated before
   * the audit entry (`test/numbering-series.test.ts` reads the file top to bottom).
   */
  private async file(tx: TenantTransaction, caller: Caller, draft: VisitDraft): Promise<string> {
    const { visits, numbering, audit } = this.deps;
    const id = randomUUID();
    const number = await numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: VISIT_SERIES,
    });
    await visits.insert(tx, {
      ...draft,
      id,
      tenantId: caller.principal.tenantId,
      ref: number.formatted,
      seq: number.value,
      chainRootId: draft.chainRootId ?? id,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: 'authority_inspection.requested',
      recordType: VISIT_RECORD_TYPE,
      recordId: id,
      after: { status: draft.status, attemptNo: draft.attemptNo ?? 1 },
    });
    return id;
  }

  assertMayRequest(caller: Caller): void {
    if (!mayRequest(caller)) throw forbidden();
  }

  async create(
    tx: TenantTransaction,
    caller: Caller,
    input: AuthorityVisitCreate,
  ): Promise<string> {
    const { visits, moneyGuard } = this.deps;
    const { projectId, principal } = caller;
    this.assertMayRequest(caller);
    if (!(await visits.placeExists(tx, projectId, input.locationNodeId))) {
      throw referenceInvalid('locationNodeId');
    }
    const item = input.requirementId;
    if (item !== undefined && !(await visits.isInspectionItem(tx, projectId, item))) {
      throw referenceInvalid('requirementId');
    }
    moneyGuard.checkAll({ inspectionTypeNote: input.inspectionTypeNote });
    // A new chain would leave the open comments behind: they are verified by a re-inspection.
    const open = await visits.openChainsAt(
      tx,
      projectId,
      input.inspectionType,
      input.locationNodeId,
    );
    const [first] = open;
    if (first !== undefined) {
      const count = open.reduce((sum, chain) => sum + chain.openCount, 0);
      throw actionsOpen(count, first.chainRootId);
    }
    const slot = slotOf(input);
    // An unannounced visit is written down after the fact; every other booking looks ahead.
    if (input.initiator !== 'unannounced') this.assertPeriodAhead(slot);
    const booked = slot.scheduledStart !== null || slot.windowStart !== null;
    const id = await this.file(tx, caller, {
      projectId,
      authorityKey: input.authorityKey,
      authorityKind: input.authorityKind,
      inspectionType: input.inspectionType,
      inspectionTypeNote: input.inspectionTypeNote ?? null,
      initiator: input.initiator,
      requestedByUserId: principal.userId,
      ...slot,
      hostOrgId: principal.orgId,
      hostUserId: principal.userId,
      status: booked ? 'scheduled' : 'requested',
      locationNodeId: input.locationNodeId,
      requirementId: item ?? null,
      updatedBy: principal.userId,
    });
    // A visit recorded after it happened was booked by nobody.
    if (booked && input.initiator !== 'unannounced') await this.tellBooked(tx, caller, id, slot);
    return id;
  }

  /** The next attempt of the same chain, copied from the visit that calls for it. */
  async reinspect(tx: TenantTransaction, caller: Caller, id: string): Promise<string> {
    const { visits } = this.deps;
    const { principal, projectId } = caller;
    const visit = await this.held(tx, caller, id);
    if (!mayReinspect(caller, visit)) throw forbidden();
    const chain = await visits.chain(tx, projectId, visit.chainRootId);
    const latest = chain.at(-1);
    const sources = await reinspectionSources(tx, chain);
    if (latest === undefined || !sources.has(visit.id)) throw reinspectionNotAllowed();
    return this.file(tx, caller, {
      projectId,
      authorityKey: visit.authorityKey,
      authorityKind: visit.authorityKind,
      inspectionType: visit.inspectionType,
      inspectionTypeNote: visit.inspectionTypeNote,
      initiator: 'requested',
      requestedByUserId: principal.userId,
      hostOrgId: principal.orgId,
      hostUserId: principal.userId,
      status: 'requested',
      locationNodeId: visit.locationNodeId,
      wbsNodeId: visit.wbsNodeId,
      requirementId: visit.requirementId,
      originalInspectionId: visit.id,
      chainRootId: visit.chainRootId,
      attemptNo: latest.attemptNo + 1,
      updatedBy: principal.userId,
    });
  }

  async schedule(
    tx: TenantTransaction,
    caller: Caller,
    change: Versioned,
    input: AuthorityVisitSchedule,
  ): Promise<void> {
    const { visit, status } = await this.move(tx, caller, change, 'schedule');
    const slot = slotOf(input);
    this.assertPeriodAhead(slot);
    await this.apply(tx, caller, visit.id, 'authority_inspection.scheduled', { status, ...slot });
    await this.tellBooked(tx, caller, visit.id, slot);
  }

  async hold(tx: TenantTransaction, caller: Caller, change: Versioned): Promise<void> {
    const { visit, status } = await this.move(tx, caller, change, 'mark_held');
    await this.apply(tx, caller, visit.id, 'authority_inspection.held', { status });
  }

  async cancel(
    tx: TenantTransaction,
    caller: Caller,
    change: Versioned,
    reason: string,
  ): Promise<void> {
    const { visit, status } = await this.move(tx, caller, change, 'cancel');
    this.deps.moneyGuard.checkAll({ cancelReason: reason });
    await this.apply(tx, caller, visit.id, 'authority_inspection.cancelled', {
      status,
      cancelReason: reason,
    });
  }

  async addAttendee(
    tx: TenantTransaction,
    caller: Caller,
    id: string,
    input: AuthorityAttendeeInput,
  ): Promise<void> {
    const { visits, moneyGuard, audit } = this.deps;
    const { projectId, principal } = caller;
    const visit = await this.held(tx, caller, id);
    this.assertMayRun(caller, visit);
    if (visit.status === 'cancelled') throw visitNotOpen();
    if (
      input.orgId !== undefined &&
      !(await visits.isOnProject(tx, projectId, input.orgId, input.userId))
    ) {
      throw referenceInvalid(input.userId === undefined ? 'orgId' : 'userId');
    }
    moneyGuard.checkAll({ roleLabel: input.roleLabel });
    await visits.insertAttendee(tx, {
      tenantId: principal.tenantId,
      projectId,
      inspectionId: id,
      side: input.side,
      orgId: input.orgId ?? null,
      userId: input.userId ?? null,
      roleLabel: input.roleLabel ?? null,
      attended: input.attended ?? null,
      createdBy: principal.userId,
    });
    // The visit's version moves, so a screen that shows the old list is told it is stale.
    await visits.update(tx, id, {}, principal.userId);
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_inspection.attendee_added',
      recordType: VISIT_RECORD_TYPE,
      recordId: id,
      after: { side: input.side },
    });
  }

  /** The last day of a period is still bookable (UAE date). */
  private assertPeriodAhead({ windowEnd }: ReturnType<typeof slotOf>): void {
    if (windowEnd !== null && windowEnd < dubaiDateOf(this.deps.clock.now())) throw periodPassed();
  }

  private async tellBooked(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    inspectionId: string,
    { windowStart, windowEnd }: ReturnType<typeof slotOf>,
  ): Promise<void> {
    await sendVisitNotice(
      tx,
      this.deps.outbox,
      { type: 'user', id: principal.userId },
      {
        tenantId: principal.tenantId,
        projectId,
        inspectionId,
        notice: 'booked',
        windowStart,
        windowEnd,
      },
    );
  }

  assertMayRun(caller: Caller, visit: VisitRow): void {
    if (!mayRun(caller, visit)) throw forbidden();
  }

  /** The visit, locked for this change. */
  private async held(tx: TenantTransaction, caller: Caller, id: string): Promise<VisitRow> {
    const visit = await this.deps.visits.find(tx, caller.projectId, id, { lock: true });
    if (visit === null) throw requirementNotFound();
    return visit;
  }

  private async move(
    tx: TenantTransaction,
    caller: Caller,
    change: Versioned,
    command: VisitCommand,
  ): Promise<{ visit: VisitRow; status: VisitStatus }> {
    const visit = await this.held(tx, caller, change.id);
    this.assertMayRun(caller, visit);
    assertRowVersionMatches(change.expectedRowVersion, visit.rowVersion);
    const status = nextStatus(visit.status as VisitStatus, command);
    if (status === null) throw visitNotOpen();
    return { visit, status };
  }

  private async apply(
    tx: TenantTransaction,
    caller: Caller,
    id: string,
    action: string,
    changes: Parameters<AuthorityVisitRepository['update']>[2],
  ): Promise<void> {
    const { visits, audit } = this.deps;
    await visits.update(tx, id, changes, caller.principal.userId);
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: VISIT_RECORD_TYPE,
      recordId: id,
      after: { status: changes.status ?? null },
    });
  }
}
