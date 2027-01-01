import {
  PROBLEM_CODES,
  submittalDateChangedV1,
  type SubmittalDateChange,
  type SubmittalDateKind,
  type SubmittalDates,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { readProjectStage } from '../../../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../../../platform/authz/stage-check.js';
import { dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import { parseIfMatch } from '../../../../platform/concurrency/index.js';
import type { Database } from '../../../../platform/database/database.js';
import type { RequestScope } from '../../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../../platform/errors/domain-error.js';
import type { Outbox } from '../../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../../platform/money-guard/index.js';
import type { SubmittalDays } from '../submittal-days.js';
import {
  notAllowed,
  notFound,
  SubmittalError,
  SUBMITTAL_ERROR_REASONS,
} from '../submittal.errors.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from '../submittal.model.js';
import type { SubmittalRepository } from '../submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from '../submittal.schema.js';
import { assertDayAllowed, assertLater } from './date-rules.js';
import { actionsFor, standingOf, type Standing } from './date-standing.js';
import type { DateEvent, SentRevision, SubmittalDateRepository } from './date.repository.js';
import { reviewerCompany, type ReviewerInstances } from './reviewer-company.js';

export interface DateServiceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly submittals: Pick<SubmittalRepository, 'find'>;
  readonly dates: SubmittalDateRepository;
  readonly instances: ReviewerInstances;
  readonly days: SubmittalDays;
  readonly moneyGuard: Pick<MoneyGuard, 'check'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly stageOf: typeof readProjectStage;
  readonly logger: Pick<PinoLogger, 'info' | 'error'>;
}

export interface DateReader {
  readonly caller: SubmittalCaller;
  readonly access: SubmittalAccess;
  readonly projectId: string;
  readonly submittalId: string;
}

const AUDIT_ACTIONS: Readonly<Record<SubmittalDateChange['change'], SubmittalDateKind>> = {
  requestExtension: 'extension_requested',
  grantExtension: 'extension_granted',
  refuseExtension: 'extension_refused',
  setResubmitBy: 'resubmit_by_set',
};

const versionChanged = () =>
  new DomainError(PROBLEM_CODES.staleVersion, 409, 'The dates changed since you read them.');
const stateInvalid = (message: string) =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.stateInvalid, message);

interface Read {
  readonly record: Submittal;
  readonly sent: SentRevision | null;
  readonly events: readonly DateEvent[];
  readonly standing: Standing | null;
  readonly isSubmitter: boolean;
  readonly isReviewer: boolean;
}

/**
 * The dates of a submittal that was sent: what they are, and the moves of the date to send it
 * again. The submitter asks; the company of the consultant's step answers or gives more time.
 */
export class SubmittalDateService {
  constructor(private readonly dependencies: DateServiceDependencies) {}

  private async look(tx: TenantTransaction, reader: DateReader): Promise<Read> {
    const { submittals, dates, instances, days } = this.dependencies;
    const { caller, access, projectId, submittalId } = reader;
    const record = await submittals.find(tx, projectId, submittalId);
    if (record === null || !access.mayView(record)) throw notFound();
    const sent = await dates.latestSent(tx, submittalId);
    const events = await dates.eventsOf(
      tx,
      record.revisions.map((revision) => revision.id),
    );
    if (sent === null) {
      return { record, sent, events, standing: null, isSubmitter: false, isReviewer: false };
    }
    const standing = standingOf(sent, events, {
      withdrawn: record.state === 'withdrawn',
      today: dubaiDateOf(days.now()),
    });
    const isReviewer =
      (await reviewerCompany(tx, instances, sent)) === caller.orgId &&
      access.mayDecide(record, 'submittal:review');
    return { record, sent, events, standing, isSubmitter: access.mayCreate(record), isReviewer };
  }

  /** The dates in a transaction of their own, for the request that only reads them. */
  open(scope: RequestScope, reader: DateReader): Promise<SubmittalDates> {
    return this.dependencies.database.withScope(scope, (tx) => this.read(tx, reader));
  }

  async read(tx: TenantTransaction, reader: DateReader): Promise<SubmittalDates> {
    const { record, sent, events, standing, isSubmitter, isReviewer } = await this.look(tx, reader);
    const revisionNo = new Map(record.revisions.map(({ id, revisionNo: no }) => [id, no]));
    const pending = standing?.pending ?? null;
    return {
      version: standing?.version ?? 1,
      revisionNo: sent?.revisionNo ?? record.revisionNo,
      review: { first: sent?.reviewFirst ?? null, current: sent?.reviewCurrent ?? null },
      resubmission: {
        first: sent?.resubmissionFirst ?? null,
        current: sent?.resubmissionCurrent ?? null,
      },
      resubmissionOverdue: standing?.overdue ?? false,
      pendingRequest:
        pending === null
          ? null
          : { date: pending.dateAfter, reason: pending.reason ?? '', at: pending.at.toISOString() },
      changes: events.map((event) => ({
        revisionNo: revisionNo.get(event.revisionId) ?? 0,
        kind: event.kind,
        dateBefore: event.dateBefore,
        dateAfter: event.dateAfter,
        reason: event.reason,
        organisationId: event.byOrgId,
        organisationName: event.organisationName,
        at: event.at.toISOString(),
      })),
      actions: standing === null ? [] : [...actionsFor(standing, { isSubmitter, isReviewer })],
    };
  }

  /**
   * Whose move it is, and whether the project's stage still takes it, apart from what the dates
   * allow now. Also asked before a replay. The route asks only for the right to view, so the stage
   * gate of the write runs here, under the right each side acts with.
   */
  private async assertSide(
    tx: TenantTransaction,
    reader: DateReader,
    found: Read,
    change: SubmittalDateChange['change'],
  ): Promise<void> {
    const asks = change === 'requestExtension';
    if (!(asks ? found.isSubmitter : found.isReviewer)) throw notAllowed();
    const { caller, projectId } = reader;
    await assertStageAllows({
      principalId: caller.userId,
      permission: asks ? 'submittal:create' : 'submittal:review',
      resource: { projectId, resourceType: SUBMITTAL_RECORD_TYPE },
      readStage: (id) =>
        this.dependencies.stageOf(tx, { tenantId: caller.tenantId, projectId: id }),
      logger: this.dependencies.logger,
    });
  }

  async assertMayChange(
    tx: TenantTransaction,
    reader: DateReader,
    change: SubmittalDateChange['change'],
  ): Promise<void> {
    await this.assertSide(tx, reader, await this.look(tx, reader), change);
  }

  async change(
    tx: TenantTransaction,
    reader: DateReader,
    body: SubmittalDateChange,
    ifMatch: string | undefined,
  ): Promise<SubmittalDates> {
    const { dates, moneyGuard, days, audit } = this.dependencies;
    const { caller, projectId, submittalId } = reader;
    await dates.lock(tx, projectId, submittalId);
    const found = await this.look(tx, reader);
    await this.assertSide(tx, reader, found, body.change);
    const expected = parseIfMatch(ifMatch);
    const { sent, standing } = found;
    if (sent === null || !standing?.movable) {
      throw stateInvalid('There is no date to send this submittal again.');
    }
    if (expected !== standing.version) throw versionChanged();
    const after = this.dateOf(body, standing);
    const before = sent.resubmissionCurrent ?? after;
    if (body.change !== 'refuseExtension') {
      const calendar = await days.calendar(tx);
      assertDayAllowed('date', after, { calendar, now: days.now() });
      assertLater('date', after, before);
    }
    const reason = body.reason ?? null;
    moneyGuard.check('reason', reason);
    const kind = AUDIT_ACTIONS[body.change];
    const eventId = await dates.add(tx, {
      tenantId: caller.tenantId,
      projectId,
      revisionId: sent.id,
      seq: standing.nextSeq,
      kind,
      dateBefore: before,
      dateAfter: after,
      reason,
      byUserId: caller.userId,
      byOrgId: caller.orgId,
      ownerOrgId: sent.ownerOrgId,
      at: days.now(),
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: `submittal.${kind}`,
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: submittalId,
      before: { dueOn: before },
      after: { dueOn: after, revisionId: sent.id },
    });
    await this.dependencies.outbox.emit(tx, submittalDateChangedV1, {
      aggregateId: eventId,
      aggregateVersion: 1,
      projectId,
      actor: { type: 'user', id: caller.userId },
      payload: {
        submittal_id: submittalId,
        kind,
        date_after: after,
        acting_org_id: caller.orgId,
      },
    });
    return this.read(tx, reader);
  }

  /** The date a change is about: the one it names, or the one that was asked for. */
  private dateOf(body: SubmittalDateChange, { pending }: Standing): string {
    if (body.change === 'setResubmitBy') return body.date;
    if (body.change === 'requestExtension') {
      if (pending !== null) throw stateInvalid('A request for more time already waits.');
      return body.date;
    }
    if (pending === null) throw stateInvalid('No request for more time waits.');
    return pending.dateAfter;
  }
}
