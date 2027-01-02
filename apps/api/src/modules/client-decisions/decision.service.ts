/**
 * The decision requests of a project: drafts, their parts and their history. The lifecycle
 * (submit, reply, overdue) is a later slice.
 */
import { randomUUID } from 'node:crypto';
import {
  type DecisionParties,
  type CreateDecisionRequest,
  type ListDecisionsQuery,
  type UpdateDecisionRequest,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import {
  type WorkingCalendar,
  workingDayOnOrBefore,
} from '../../platform/calendar/working-calendar.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import { clientDecisions, clientDecisionUpdates } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { invalidField, notAllowed, notFound, notOpen } from './decision.errors.js';
import {
  assertDraft,
  assertSameCompanies,
  columnsOf,
  type Draft,
  keptOr,
  snapshot,
} from './decision.rules.js';
import type { Decision, DecisionAccess, DecisionCaller } from './decision.model.js';
import {
  assertCompanies,
  assertPlaces,
  assertReadable,
  sourceKindOf,
  nameableAsAffected,
  type CompanyScope,
} from './decision.references.js';
import {
  type DueDate,
  programmeDue,
  type ProgrammeDue,
  typedDueDate,
} from './decision.due-date.js';
import type { DecisionPosition, DecisionRepository } from './decision.repository.js';
import { OWNER_SIDE } from './decision.submit-rules.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';
import {
  asSentTo,
  type SentFile,
  type SentLink,
  type SentOption,
} from './decision.sent-version.js';

/** Rows read per query while a page is filled; above the largest page. */

export interface DecisionTarget {
  readonly caller: DecisionCaller;
  readonly principal: Principal;
  readonly projectId: string;
  readonly access: DecisionAccess;
  readonly id: string;
}

export type DecisionScope = Omit<DecisionTarget, 'id'>;

export interface DecisionWithParts {
  readonly decision: Decision;
  readonly options: readonly SentOption[];
  readonly links: readonly SentLink[];
  /** The reader of the sent version gets no time of writing: every file of it has gone out. */
  readonly files: readonly (SentFile & { readonly createdAt?: Date })[];
  /** When it last went out, if it ever did. */
  readonly sentAt: Date | null;
  /** What lateness is counted with. */
  readonly calendar: WorkingCalendar;
}

export interface DecisionDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: DecisionRepository;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly calendar: (tx: TenantTransaction) => Promise<WorkingCalendar>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

type Changes = Partial<typeof clientDecisions.$inferInsert>;

export class DecisionService {
  constructor(private readonly dependencies: DecisionDependencies) {}

  async createIn(
    tx: TenantTransaction,
    scope: DecisionScope,
    body: CreateDecisionRequest,
  ): Promise<DecisionWithParts> {
    const { repository, grants, clock, logger } = this.dependencies;
    const { caller, principal, projectId, access } = scope;
    const [party] = await repository.partiesOf(tx, projectId, caller.orgId);
    if (party === undefined) throw notAllowed();
    const sourceKind = sourceKindOf(body.sourceKind ?? 'manual');
    const affectedOrgId =
      body.affectedOrganisationId ??
      (party.partyType === 'main_contractor' ? caller.orgId : undefined);
    if (affectedOrgId === undefined) throw invalidField('Say which company the decision affects.');
    const due =
      body.dueDate === undefined
        ? await programmeDue(tx, repository, await this.dependencies.calendar(tx), {
            projectId,
            wbsNodeId: body.wbsNodeId ?? null,
            leadTimeWorkingDays: body.leadTimeWorkingDays ?? null,
            viewer: principal,
          })
        : typedDueDate(body.dueDate);
    const draft: Draft = {
      titleEn: body.titleEn ?? null,
      titleAr: body.titleAr ?? null,
      sourceKind,
      sourceRefId: body.sourceRefId ?? null,
      affectedOrgId,
      addressedOrgId: body.addressedOrganisationId,
      criticalToHandover: body.criticalToHandover ?? false,
      slipDaysPerDayLate: body.slipDaysPerDayLate ?? 0,
      dueReasonCode: due.dueBasis === 'manual' ? (body.dueReasonCode ?? null) : null,
      dueBasis: due.dueBasis,
    };
    assertDraft(draft);
    if (draft.sourceRefId !== null) {
      await assertReadable(tx, principal, projectId, sourceKind, draft.sourceRefId);
    }
    await assertCompanies(repository, tx, scope, draft);
    const locationPath = await assertPlaces(repository, tx, projectId, body);
    const id = randomUUID();
    const disciplineCode = body.disciplineCode ?? null;
    if (!access.mayCreate({ ownerOrgId: caller.orgId, disciplineCode, locationPath })) {
      throw notAllowed();
    }
    const now = clock.now();
    await tx.insert(clientDecisions).values({
      ...draft,
      id,
      tenantId: caller.tenantId,
      projectId,
      ownerOrgId: caller.orgId,
      raisedByParticipantId: party.participantId,
      createdBy: caller.userId,
      updatedBy: caller.userId,
      createdAt: now,
      updatedAt: now,
      category: body.category,
      responseKind: body.responseKind ?? 'choice',
      description: body.description ?? null,
      lang: body.lang,
      wbsNodeId: body.wbsNodeId ?? null,
      locationNodeId: body.locationNodeId ?? null,
      disciplineCode,
      leadTimeWorkingDays: body.leadTimeWorkingDays ?? null,
      ...due,
      effectAreas: body.effectAreas ?? [],
      hasCostIfLate: body.hasCostIfLate ?? false,
      lateEffectText: body.lateEffectText ?? null,
      lateEffectLang: body.lateEffectLang ?? null,
    });
    await grants.grant(
      tx,
      { userId: caller.userId },
      {
        recordType: DECISION_RECORD_TYPE,
        recordId: id,
        orgId: caller.orgId,
        grantRole: 'originator',
      },
    );
    const created = await repository.find(tx, projectId, id);
    if (created === null) throw new Error('The decision just created cannot be read back.');
    await tx.insert(clientDecisionUpdates).values({
      tenantId: caller.tenantId,
      projectId,
      decisionId: id,
      kind: 'created',
      dueOnAfter: created.dueOn,
      reasonCode: created.dueReasonCode,
      orgId: caller.orgId,
      actorId: caller.userId,
      at: now,
    });
    await this.record(tx, caller, 'client_decision.created', null, created);
    logger.info({ projectId, decisionId: id }, 'Decision draft created');
    const calendar = await this.dependencies.calendar(tx);
    return { decision: created, options: [], links: [], files: [], sentAt: null, calendar };
  }

  async get(target: DecisionTarget): Promise<DecisionWithParts> {
    const { caller, projectId, access, id } = target;
    return this.inScope(caller, projectId, async (tx) =>
      this.withParts(tx, await this.visible(tx, projectId, access, id)),
    );
  }

  /** What the form offers. The same rules as `assertCompanies` and the submit guard. */
  async parties({ caller, projectId }: CompanyScope): Promise<DecisionParties> {
    const { repository } = this.dependencies;
    return this.inScope(caller, projectId, async (tx) => {
      const companies = await repository.companies(tx, projectId);
      const limit = await nameableAsAffected(repository, tx, { caller, projectId });
      const once = (rows: typeof companies) =>
        [...new Map(rows.map((row) => [row.organisationId, row.name])).entries()].map(
          ([organisationId, name]) => ({ organisationId, name }),
        );
      return {
        addressees: once(companies.filter((company) => OWNER_SIDE.has(company.partyType))),
        affected: once(
          companies.filter((company) => limit === null || limit.has(company.organisationId)),
        ),
      };
    });
  }

  async history({ caller, projectId, access, id }: DecisionTarget) {
    return this.inScope(caller, projectId, async (tx) => {
      const decision = await this.visible(tx, projectId, access, id);
      const { repository } = this.dependencies;
      const updates = await repository.updates(tx, id);
      if (!decision.readsSentVersion) return updates;
      // A date moved since the last send is one of the changes that have not gone out.
      const sentAt = await repository.lastSentAt(tx, id);
      return updates.filter(
        ({ kind, at }) =>
          (kind !== 'redated' && kind !== 'baseline_revised') || (sentAt !== null && at <= sentAt),
      );
    });
  }

  /** Rows the policy hides are skipped, so a page is short only when the log ends. */
  async list(
    { caller, projectId, access }: DecisionScope,
    query: Omit<ListDecisionsQuery, 'cursor'>,
    from?: DecisionPosition,
  ): Promise<{
    readonly items: readonly Decision[];
    readonly next: DecisionPosition | null;
    readonly calendar: WorkingCalendar;
  }> {
    const { repository } = this.dependencies;
    const { limit, ...filters } = query;
    return this.inScope(caller, projectId, async (tx) => {
      const facts = await repository.readingFacts(tx, projectId, caller.orgId);
      const readable = facts.filter((fact) => access.mayView(fact));
      const calendar = await this.dependencies.calendar(tx);
      const today = dubaiDateOf(this.dependencies.clock.now());
      const found = await repository.page(
        tx,
        projectId,
        filters,
        caller.orgId,
        from,
        limit + 1,
        workingDayOnOrBefore(calendar, today),
        readable.length === facts.length ? undefined : readable,
      );
      const shown = found.slice(0, limit);
      // Asked again of each row: one written between the two reads is not shown unasked.
      const items = shown
        .map((row) => asSentTo(row, caller.orgId))
        .filter((row) => access.mayView(row));
      // The cursor is the position the database sorted by, which is what the caller is shown.
      const end = shown.at(-1);
      const last = end && asSentTo(end, caller.orgId);
      return {
        items,
        next: found.length > limit && last ? { dueOn: last.dueOn, id: last.id } : null,
        calendar,
      };
    });
  }

  async update(
    target: DecisionTarget,
    expectedRowVersion: number,
    input: UpdateDecisionRequest,
  ): Promise<DecisionWithParts> {
    const { caller, principal, projectId, access, id } = target;
    const { repository } = this.dependencies;
    return this.inScope(caller, projectId, async (tx) => {
      const before = await this.locked(tx, target, expectedRowVersion);
      const due = await this.newDue(tx, principal, projectId, before, input);
      const dueBasis = due?.dueBasis ?? before.dueBasis;
      const draft: Draft = {
        titleEn: keptOr(input.titleEn, before.titleEn),
        titleAr: keptOr(input.titleAr, before.titleAr),
        sourceKind:
          input.sourceKind === undefined ? before.sourceKind : sourceKindOf(input.sourceKind),
        sourceRefId: keptOr(input.sourceRefId, before.sourceRefId),
        affectedOrgId: input.affectedOrganisationId ?? before.affectedOrgId,
        addressedOrgId: input.addressedOrganisationId ?? before.addressedOrgId,
        criticalToHandover: input.criticalToHandover ?? before.criticalToHandover,
        slipDaysPerDayLate: input.slipDaysPerDayLate ?? before.slipDaysPerDayLate,
        dueReasonCode:
          dueBasis === 'manual' ? keptOr(input.dueReasonCode, before.dueReasonCode) : null,
        dueBasis,
      };
      assertDraft(draft);
      assertSameCompanies(before, draft);
      if (input.sourceKind !== undefined || input.sourceRefId !== undefined) {
        if (draft.sourceRefId !== null) {
          await assertReadable(tx, principal, projectId, draft.sourceKind, draft.sourceRefId);
        }
      }
      await assertCompanies(repository, tx, target, draft);
      const locationPath = await assertPlaces(repository, tx, projectId, input);
      const moved = {
        ...before,
        disciplineCode: keptOr(input.disciplineCode, before.disciplineCode),
        ...(input.locationNodeId === undefined ? {} : { locationPath }),
      };
      if (!access.mayEdit(moved)) throw notAllowed();
      await this.write(tx, caller, id, {
        ...columnsOf(input),
        ...due,
        dueReasonCode: draft.dueReasonCode,
      });
      const saved = await this.visible(tx, projectId, access, id);
      if (saved.dueOn !== before.dueOn) {
        await tx.insert(clientDecisionUpdates).values({
          tenantId: caller.tenantId,
          projectId,
          decisionId: id,
          kind: 'redated',
          dueOnBefore: before.dueOn,
          dueOnAfter: saved.dueOn,
          reasonCode: saved.dueReasonCode,
          orgId: caller.orgId,
          actorId: caller.userId,
          at: this.dependencies.clock.now(),
        });
      }
      await this.record(tx, caller, 'client_decision.edited', before, saved);
      return this.withParts(tx, saved);
    });
  }

  /**
   * What an edit does to the due date: a typed date is manual; `null`, or a change of the activity
   * or the lead time of a derived date, takes it from the programme; else it stands.
   */
  private async newDue(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    before: Decision,
    input: UpdateDecisionRequest,
  ): Promise<DueDate | ProgrammeDue | undefined> {
    if (typeof input.dueDate === 'string') return typedDueDate(input.dueDate);
    const moved = input.wbsNodeId !== undefined || input.leadTimeWorkingDays !== undefined;
    if (input.dueDate !== null && !(moved && before.dueBasis === 'programme_derived')) {
      return undefined;
    }
    return programmeDue(tx, this.dependencies.repository, await this.dependencies.calendar(tx), {
      projectId,
      wbsNodeId: keptOr(input.wbsNodeId, before.wbsNodeId),
      leadTimeWorkingDays: keptOr(input.leadTimeWorkingDays, before.leadTimeWorkingDays),
      viewer: principal,
    });
  }

  /**
   * The lock, the version, the state and the right, in that order: what every write of a decision
   * or of one of its parts starts with. `expectedRowVersion` is left out where the request adds or
   * removes a part and so cannot overwrite anything.
   */
  async locked(
    tx: TenantTransaction,
    target: DecisionTarget,
    expectedRowVersion?: number,
  ): Promise<Decision> {
    await this.dependencies.repository.lock(tx, target.id);
    const decision = await this.assertMayEdit(tx, target);
    if (expectedRowVersion !== undefined && decision.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, decision.rowVersion);
    }
    if (decision.status !== 'draft' && decision.status !== 'returned') throw notOpen();
    return decision;
  }

  async assertMayEdit(
    tx: TenantTransaction,
    { projectId, access, id }: DecisionTarget,
  ): Promise<Decision> {
    const decision = await this.visible(tx, projectId, access, id);
    if (!access.mayEdit(decision)) throw notAllowed();
    return decision;
  }

  /** Moves the decision on after one of its parts changed, and answers with the whole of it. */
  async touched(
    tx: TenantTransaction,
    target: DecisionTarget,
    action: string,
    before: Decision,
  ): Promise<DecisionWithParts> {
    const { caller, projectId, access, id } = target;
    await this.write(tx, caller, id, {});
    const saved = await this.visible(tx, projectId, access, id);
    await this.record(tx, caller, action, before, saved);
    return this.withParts(tx, saved);
  }

  inScope<T>(
    caller: DecisionCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      work,
    );
  }

  async withParts(tx: TenantTransaction, decision: Decision): Promise<DecisionWithParts> {
    const { repository } = this.dependencies;
    const sent = decision.readsSentVersion ? decision.sentContent : null;
    // In turn: a transaction has one connection.
    const options = sent?.options ?? (await repository.options(tx, decision.id));
    const links = sent?.links ?? (await repository.links(tx, decision.id));
    const files = sent?.files ?? (await repository.files(tx, decision.id));
    const sentAt = await repository.lastSentAt(tx, decision.id);
    const calendar = await this.dependencies.calendar(tx);
    return { decision, options, links, files, sentAt, calendar };
  }

  async visible(
    tx: TenantTransaction,
    projectId: string,
    access: DecisionAccess,
    id: string,
  ): Promise<Decision> {
    const decision = await this.dependencies.repository.find(tx, projectId, id);
    if (decision === null) throw notFound();
    const shown = asSentTo(decision, access.organisationId);
    if (!access.mayView(shown)) throw notFound();
    return shown;
  }

  private async write(
    tx: TenantTransaction,
    caller: DecisionCaller,
    id: string,
    set: Changes,
  ): Promise<void> {
    await tx
      .update(clientDecisions)
      .set({ ...set, updatedBy: caller.userId, updatedAt: this.dependencies.clock.now() })
      .where(eq(clientDecisions.id, id));
  }

  async record(
    tx: TenantTransaction,
    caller: DecisionCaller,
    action: string,
    before: Decision | null,
    after: Decision,
    reason?: string,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: DECISION_RECORD_TYPE,
      recordId: after.id,
      ...(before === null ? {} : { before: snapshot(before) }),
      after: { ...snapshot(after), ...(reason === undefined ? {} : { reason }) },
    });
  }
}
