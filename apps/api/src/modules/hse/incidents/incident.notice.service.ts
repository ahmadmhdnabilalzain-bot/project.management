/** Whether the authorities were told: reading the notices and recording a person's answer. */
import {
  containsPersonalIdentifier,
  type IncidentNotice,
  type IncidentNoticeList,
  type NoticeNotRequired,
  type RecordNoticeSent,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { RuleRegistry } from '@pm/rules';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden, hseNotFound } from '../hse.errors.js';
import { displayState } from './domain/notice.js';
import { assertHandles, handles } from './incident.access.js';
import { identifierInText, noticeNotPending, sentOutOfRange } from './incident.errors.js';
import type { IncidentNoticeRepository, NoticeRow } from './incident.notice.repository.js';
import type { IncidentReads } from './incident.read.js';
import type { IncidentRepository, FoundIncident } from './incident.repository.js';

export interface NoticeDependencies {
  readonly reads: IncidentReads;
  readonly notices: IncidentNoticeRepository;
  readonly incidents: Pick<IncidentRepository, 'lock' | 'wasClassed'>;
  readonly registry: Pick<RuleRegistry, 'listPacks'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface NoticeCommand {
  readonly caller: Caller;
  readonly incidentId: string;
  readonly noticeId: string;
  readonly expectedRowVersion: number;
}

export class IncidentNoticeService {
  constructor(private readonly deps: NoticeDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: Caller,
    incidentId: string,
  ): Promise<IncidentNoticeList> {
    const incident = await this.deps.reads.visible(tx, caller, incidentId);
    return this.listOf(tx, caller.principal, incident);
  }

  async recordSent(
    tx: TenantTransaction,
    command: NoticeCommand,
    input: RecordNoticeSent,
  ): Promise<IncidentNoticeList> {
    const { incident, notice } = await this.pending(tx, command);
    const now = this.deps.clock.now();
    const sentAt = new Date(input.sentAt);
    if (sentAt < incident.occurredAt || sentAt > now) throw sentOutOfRange();
    this.guard('referenceNo', input.referenceNo);
    await this.answer(tx, command, notice, {
      status: 'sent',
      sentAt,
      sentBy: command.caller.principal.userId,
      method: input.method,
      referenceNo: input.referenceNo ?? null,
      updatedAt: now,
    });
    return this.listOf(tx, command.caller.principal, incident);
  }

  async markNotRequired(
    tx: TenantTransaction,
    command: NoticeCommand,
    input: NoticeNotRequired,
  ): Promise<IncidentNoticeList> {
    const { incident, notice } = await this.pending(tx, command);
    // Nobody alone both reports a death and decides that an authority is not told of it.
    if (
      incident.reportedBy === command.caller.principal.userId &&
      (await this.deps.incidents.wasClassed(tx, incident.id, ['fatality']))
    ) {
      throw hseForbidden();
    }
    this.guard('reason', input.reason);
    const now = this.deps.clock.now();
    await this.answer(tx, command, notice, {
      status: 'not_required',
      notRequiredReason: input.reason,
      decidedBy: command.caller.principal.userId,
      decidedAt: now,
      updatedAt: now,
    });
    return this.listOf(tx, command.caller.principal, incident);
  }

  private async pending(tx: TenantTransaction, command: NoticeCommand) {
    await this.deps.incidents.lock(tx, command.incidentId);
    const incident = await this.deps.reads.visible(tx, command.caller, command.incidentId);
    assertHandles(command.caller.principal, incident, 'incident:notify_authority');
    const notice = (await this.deps.notices.list(tx, incident.id)).find(
      (one) => one.id === command.noticeId,
    );
    if (notice === undefined) throw hseNotFound();
    if (notice.status !== 'pending' || incident.status === 'void') throw noticeNotPending();
    assertRowVersionMatches(command.expectedRowVersion, notice.rowVersion);
    return { incident, notice };
  }

  private async answer(
    tx: TenantTransaction,
    command: NoticeCommand,
    notice: NoticeRow,
    values: Parameters<IncidentNoticeRepository['change']>[3],
  ): Promise<void> {
    const done = await this.deps.notices.change(tx, notice.id, command.expectedRowVersion, values);
    if (!done) {
      throw new StaleVersionError(command.expectedRowVersion, command.expectedRowVersion + 1);
    }
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: command.caller.principal.userId,
      action: `incident.notice_${String(values.status)}`,
      recordType: 'incident',
      recordId: command.incidentId,
      after: { noticeId: notice.id, ruleKey: notice.ruleKey, step: notice.step },
    });
  }

  private guard(field: string, text: string | undefined): void {
    if (text === undefined) return;
    if (containsPersonalIdentifier(text)) throw identifierInText(field);
    this.deps.moneyGuard.checkAll({ [field]: text });
  }

  private async listOf(
    tx: TenantTransaction,
    principal: Principal,
    incident: FoundIncident,
  ): Promise<IncidentNoticeList> {
    // Method, reference and reason are the notifiers' own; everybody else learns that it was sent.
    const own = handles(principal, incident, 'incident:notify_authority');
    const now = this.deps.clock.now();
    const rows = await this.deps.notices.list(tx, incident.id);
    return {
      rulesLoaded: this.deps.registry.listPacks().length > 0,
      items: rows.map((row) => noticeOf(row, own, now)),
    };
  }
}

const noticeOf = (row: NoticeRow, own: boolean, now: Date): IncidentNotice => ({
  id: row.id,
  ruleKey: row.ruleKey,
  step: row.step,
  sourceTitle: row.sourceTitle,
  sourceUrl: row.sourceUrl,
  mark: row.mark as IncidentNotice['mark'],
  recipients: row.recipients,
  dueAt: row.dueAt?.toISOString() ?? null,
  calendarConfirmed: row.calendarConfirmed,
  status: row.status as IncidentNotice['status'],
  displayState: displayState(
    { status: row.status as IncidentNotice['status'], triggerAt: row.triggerAt, dueAt: row.dueAt },
    now,
  ),
  sentAt: row.sentAt?.toISOString() ?? null,
  method: own ? (row.method as IncidentNotice['method']) : null,
  referenceNo: own ? row.referenceNo : null,
  notRequiredReason: own ? row.notRequiredReason : null,
  rowVersion: row.rowVersion,
});
