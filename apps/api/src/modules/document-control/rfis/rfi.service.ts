import { randomUUID } from 'node:crypto';
import {
  type AnswerRfiRequest,
  type CreateRfiRequest,
  type ListRfisQuery,
  RFI_ANSWER_DAYS,
  type RfiParties,
  type RedirectRfiRequest,
  type RfiAction,
  rfiChangedV1,
  type RfiEntryKind,
  type RfiTextRequest,
  type UpdateRfiRequest,
  type VoidRfiRequest,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../../platform/calendar/working-calendar.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import { rfiAnswers, rfiEntries, rfis } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { retireUpload } from '../../attachments/retire-upload.js';
import type { UncheckedObject } from '../../attachments/retired-objects.js';
import { seriesOf } from '../document-control.numbering.js';
import { dueAfter, positionOf, resumed, RFI_RULES, stateAllows } from './domain/rfi-rules.js';
import { readerCompanies } from '../submittals/submittal-readers.js';
import { rfiAccess } from './rfi.access.js';
import { mayAnswerSomething } from './rfi.resource.js';
import {
  addresseeGone,
  badReference,
  fileNotFound,
  fileRefused,
  filesBeingChecked,
  criticalPathIncomplete,
  nobodyToAnswer,
  notAllowed,
  notFound,
  wrongState,
} from './rfi.errors.js';
import type { Rfi, RfiAccess, RfiCaller, RfiEntry } from './rfi.model.js';
import { peopleOfCompany } from './rfi.people.js';
import type { RfiListRow, RfiRepository } from './rfi.repository.js';
import { RFI_ANSWER_RECORD_TYPE, RFI_RECORD_TYPE } from './rfi.schema.js';

/** A file in one of these states may still turn out clean by itself. */
const FILE_STILL_COMING: ReadonlySet<string> = new Set(['pending_upload', 'quarantined']);

/** Rows read per query while a page is filled; above the largest page. */
const BATCH = 200;

/** What a command takes beside the record. */
export type RfiCommand =
  | { readonly action: 'issue' | 'close' }
  | {
      readonly action: 'requestClarification' | 'reply' | 'reopen';
      readonly input: RfiTextRequest;
    }
  | { readonly action: 'answer'; readonly input: AnswerRfiRequest }
  | { readonly action: 'void'; readonly input: VoidRfiRequest }
  | { readonly action: 'redirect'; readonly input: RedirectRfiRequest };

export interface RfiTarget {
  readonly caller: RfiCaller;
  readonly projectId: string;
  readonly access: RfiAccess;
  readonly id: string;
}

export interface RfiWithEntries {
  readonly rfi: Rfi;
  readonly entries: readonly RfiEntry[];
  /** The open place for answer files, when the caller's company has one. */
  readonly answerFilesRecordId?: string | null;
}

export interface RfiDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: RfiRepository;
  readonly grants: Pick<RecordGrantService, 'grant' | 'revoke'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly calendar: (tx: TenantTransaction) => Promise<WorkingCalendar>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

type Changes = Partial<typeof rfis.$inferInsert>;

interface Step {
  readonly set: Changes;
  /** Done once the row has moved: the database reads the access as it was before the move. */
  readonly after?: () => Promise<void>;
  readonly entry?: {
    readonly kind: RfiEntryKind;
    readonly input: RfiTextRequest;
    readonly costImpact?: boolean;
    readonly timeImpact?: boolean;
    /** The answer that had files takes the id they hang on. */
    readonly id?: string | undefined;
  };
}

const EVENT_OF = {
  issue: 'sent',
  requestClarification: 'clarification_requested',
  reply: 'replied',
  answer: 'answered',
  close: 'closed',
  void: 'voided',
  reopen: 'reopened',
  // To the new company it is a request like any other that arrives.
  redirect: 'sent',
} as const satisfies Record<Exclude<RfiAction, 'edit'>, string>;

const AUDIT_OF = {
  issue: 'rfi.issue',
  requestClarification: 'rfi.clarification_request',
  reply: 'rfi.reply',
  answer: 'rfi.answer',
  close: 'rfi.close',
  void: 'rfi.void',
  reopen: 'rfi.reopen',
  redirect: 'rfi.redirect',
} as const;

/** The audit log keeps what moved, never the words of the question. */
const snapshot = (rfi: Rfi) => ({
  state: rfi.state,
  ref: rfi.ref,
  dueOn: rfi.dueOn,
  pausedDays: rfi.pausedDays,
  addressedOrgId: rfi.addressedOrgId,
  rowVersion: rfi.rowVersion,
});

/** A request for information: drafted, sent, answered and closed (design 02 §3.6). */
export class RfiService {
  constructor(private readonly dependencies: RfiDependencies) {}

  async createIn(
    tx: TenantTransaction,
    caller: RfiCaller,
    projectId: string,
    access: RfiAccess,
    input: CreateRfiRequest,
  ): Promise<RfiWithEntries> {
    const { repository, grants, clock, logger } = this.dependencies;
    const fields = columnsOf(input);
    const locationPath = await this.checkReferences(tx, projectId, caller.orgId, input);
    assertCriticalPath(input);
    const id = randomUUID();
    const allowed = access.mayCreate({
      ownerOrgId: caller.orgId,
      addressedOrgId: input.addressedOrganisationId,
      disciplineCode: input.disciplineCode,
      locationPath,
    });
    if (!allowed) throw notAllowed();
    const at = clock.now();
    // No `RETURNING`: the row is hidden even from its inserter until the originator grant exists.
    await tx.insert(rfis).values({
      ...(fields as typeof rfis.$inferInsert),
      answerDays: input.answerDays ?? RFI_ANSWER_DAYS,
      id,
      tenantId: caller.tenantId,
      projectId,
      ownerOrgId: caller.orgId,
      createdBy: caller.userId,
      updatedBy: caller.userId,
      createdAt: at,
      updatedAt: at,
    });
    await grants.grant(
      tx,
      { userId: caller.userId },
      { recordType: RFI_RECORD_TYPE, recordId: id, orgId: caller.orgId, grantRole: 'originator' },
    );
    const created = await repository.find(tx, projectId, id);
    if (created === null) throw new Error('The request just created cannot be read back.');
    await this.record(tx, caller, 'rfi.create', null, created);
    logger.info({ projectId, rfiId: id }, 'RFI draft created');
    return { rfi: created, entries: [] };
  }

  async get({ caller, projectId, access, id }: RfiTarget): Promise<RfiWithEntries> {
    return this.inScope(caller, projectId, async (tx) => {
      const rfi = await this.visible(tx, projectId, access, id);
      return this.withEntries(tx, caller, rfi);
    });
  }

  private async withEntries(
    tx: TenantTransaction,
    caller: RfiCaller,
    rfi: Rfi,
  ): Promise<RfiWithEntries> {
    const { repository } = this.dependencies;
    const entries = await repository.entries(tx, rfi.id);
    // Only the company asked holds an unsent place, so for anyone else there is none to find.
    const awaited = rfi.state === 'open' || rfi.state === 'clarification_requested';
    const held = awaited ? await repository.openAnswerFiles(tx, rfi.id, caller.orgId) : undefined;
    return { rfi, entries, answerFilesRecordId: held ?? null };
  }

  /** Who a request of this company can be addressed to, and asked for. */
  async parties(caller: RfiCaller, projectId: string): Promise<RfiParties> {
    const { repository } = this.dependencies;
    return this.inScope(caller, projectId, async (tx) => {
      const others = await repository.otherParties(tx, projectId, caller.orgId);
      const named = ({ organisationId, name }: (typeof others)[number]) => ({
        organisationId,
        name,
      });
      const addressees: RfiParties['addressees'] = [];
      // In turn: one connection, and a project has a handful of companies.
      for (const party of others.filter((other) => other.accessMode === 'user')) {
        const people = await peopleOfCompany(tx, {
          tenantId: caller.tenantId,
          projectId,
          organisationId: party.organisationId,
        });
        if (people.some((person) => mayAnswerSomething(person, projectId))) {
          addressees.push(named(party));
        }
      }
      const appointed = await repository.appointedSubcontractors(tx, projectId, caller.orgId);
      const onRecord = others.filter((other) => appointed.has(other.organisationId));
      return { addressees, subcontractors: onRecord.map(named) };
    });
  }

  /** Rows the policy hides are skipped, so a page is short only when the log ends. */
  async list(
    caller: RfiCaller,
    projectId: string,
    access: RfiAccess,
    query: Omit<ListRfisQuery, 'cursor'>,
    from?: InstantPosition,
  ): Promise<{ readonly items: readonly Rfi[]; readonly next: InstantPosition | null }> {
    const { repository, clock } = this.dependencies;
    const { limit } = query;
    return this.inScope(caller, projectId, async (tx) => {
      const visible: RfiListRow[] = [];
      let after = from;
      for (;;) {
        const page = await repository.page(tx, projectId, {
          states: query['filter[state]'],
          overdueOn: query['filter[overdue]'] === 'true' ? dubaiDateOf(clock.now()) : undefined,
          waitingOn: query['filter[waitingOn]'] === 'me' ? caller.orgId : undefined,
          after,
          limit: BATCH,
        });
        visible.push(...page.filter((row) => access.mayView(row)));
        const end = page.at(-1);
        after = end && { at: end.cursorAt, id: end.id };
        if (visible.length > limit || page.length < BATCH) break;
      }
      const items = visible.slice(0, limit);
      const last = items.at(-1);
      return {
        items,
        next: visible.length > limit && last ? { at: last.cursorAt, id: last.id } : null,
      };
    });
  }

  async update(
    target: RfiTarget,
    expectedRowVersion: number,
    input: UpdateRfiRequest,
  ): Promise<RfiWithEntries> {
    const { caller, projectId, access, id } = target;
    return this.inScope(caller, projectId, async (tx) => {
      const before = await this.locked(tx, target, 'edit', expectedRowVersion);
      const disciplineCode = input.disciplineCode ?? before.disciplineCode;
      const locationPath = await this.checkReferences(tx, projectId, before.ownerOrgId, {
        addressedOrganisationId: input.addressedOrganisationId ?? before.addressedOrgId,
        locationNodeId: input.locationNodeId,
        subcontractorOrganisationId: input.subcontractorOrganisationId,
      });
      assertCriticalPath({
        criticalPath: input.criticalPath ?? before.criticalPath,
        blockedDescription: keptOr(input.blockedDescription, before.blockedDescription),
        blockedFrom: keptOr(input.blockedFrom, before.blockedFrom),
      });
      const moved = {
        ...before,
        disciplineCode,
        ...(input.locationNodeId === undefined ? {} : { locationPath }),
      };
      if (!access.mayEdit(moved)) throw notAllowed();
      await this.write(tx, caller, id, columnsOf(input));
      const saved = await this.visible(tx, projectId, access, id);
      await this.record(tx, caller, 'rfi.update', before, saved);
      return { rfi: saved, entries: [] };
    });
  }

  /** May this caller run this command? Also asked before a stored answer is replayed to them. */
  async assertMay(
    tx: TenantTransaction,
    { projectId, access, id }: RfiTarget,
    action: RfiAction,
  ): Promise<Rfi> {
    const rfi = await this.visible(tx, projectId, access, id);
    if (!access[RFI_RULES[action].right](rfi)) throw notAllowed();
    return rfi;
  }

  /** One command, inside the caller's scoped transaction (the idempotency one). */
  async runIn(
    tx: TenantTransaction,
    target: RfiTarget,
    expectedRowVersion: number,
    command: RfiCommand,
  ): Promise<RfiWithEntries> {
    const { outbox, logger } = this.dependencies;
    const { caller, projectId, access, id } = target;
    const before = await this.locked(tx, target, command.action, expectedRowVersion);
    const step = await this.stepOf(tx, target, before, command);
    // The entry first: a request that a command closes takes nothing more.
    if (step.entry) {
      await tx.insert(rfiEntries).values({
        id: step.entry.id,
        tenantId: caller.tenantId,
        projectId,
        rfiId: id,
        kind: step.entry.kind,
        body: step.entry.input.body,
        lang: step.entry.input.lang,
        orgId: caller.orgId,
        createdBy: caller.userId,
        costImpact: step.entry.costImpact,
        timeImpact: step.entry.timeImpact,
      });
    }
    await this.write(tx, caller, id, step.set);
    await step.after?.();
    const after = await this.visible(tx, projectId, access, id);
    await this.record(tx, caller, AUDIT_OF[command.action], before, after);
    await outbox.emit(tx, rfiChangedV1, {
      aggregateId: id,
      aggregateVersion: after.rowVersion,
      projectId,
      actor: { type: 'user', id: caller.userId },
      payload: { rfi_id: id, change: EVENT_OF[command.action], acting_org_id: caller.orgId },
    });
    logger.info({ projectId, rfiId: id, action: command.action }, 'RFI moved on');
    return this.withEntries(tx, caller, after);
  }

  private async stepOf(
    tx: TenantTransaction,
    target: RfiTarget,
    rfi: Rfi,
    command: RfiCommand,
  ): Promise<Step> {
    const { clock, calendar } = this.dependencies;
    const now = clock.now();
    switch (command.action) {
      case 'issue':
        return { set: await this.issue(tx, target, rfi, now) };
      case 'requestClarification':
        return {
          set: { state: 'clarification_requested', clarificationAskedAt: now },
          entry: { kind: 'clarification', input: command.input },
        };
      case 'reply': {
        if (rfi.dueOn === null || rfi.clarificationAskedAt === null) throw wrongState();
        const clockRuns = resumed(await calendar(tx), {
          dueOn: rfi.dueOn,
          askedAt: rfi.clarificationAskedAt,
          repliedAt: now,
        });
        return {
          set: {
            state: 'open',
            dueOn: clockRuns.dueOn,
            pausedDays: rfi.pausedDays + clockRuns.pausedDays,
          },
          entry: { kind: 'reply', input: command.input },
        };
      }
      case 'answer':
        return {
          set: {
            state: 'answered',
            answeredAt: now,
            costImpact: command.input.costImpact,
            timeImpact: command.input.timeImpact,
          },
          entry: {
            id: await this.shareAnswerFiles(tx, target, rfi),
            kind: 'answer',
            input: command.input,
            costImpact: command.input.costImpact,
            timeImpact: command.input.timeImpact,
          },
        };
      case 'close':
        return { set: { state: 'closed', closedAt: now } };
      case 'void':
        return { set: { state: 'voided', voidReason: command.input.reason } };
      case 'redirect':
        return this.redirect(tx, target, rfi, command.input, now);
      case 'reopen':
        // A new round: the whole time to answer again, and one clarification again.
        return {
          set: {
            state: 'open',
            dueOn: dueAfter(await calendar(tx), now, rfi.answerDays),
            clarificationAskedAt: null,
            pausedDays: 0,
            costImpact: null,
            timeImpact: null,
            answeredAt: null,
          },
          entry: { kind: 'rejection', input: command.input },
        };
    }
  }

  /** Where the files of the answer being prepared go; the same place until it is sent. */
  async answerFiles(target: RfiTarget): Promise<{ readonly id: string }> {
    const { repository, grants } = this.dependencies;
    const { caller, projectId, id } = target;
    return this.inScope(caller, projectId, async (tx) => {
      await repository.lock(tx, id);
      const rfi = await this.assertMay(tx, target, 'answer');
      if (rfi.state !== 'open' && rfi.state !== 'clarification_requested') throw wrongState();
      const held = await repository.openAnswerFiles(tx, id, caller.orgId);
      if (held !== undefined) return { id: held };
      const holder = randomUUID();
      // No `RETURNING`: the row is hidden until the originator grant exists.
      await tx.insert(rfiAnswers).values({
        id: holder,
        tenantId: caller.tenantId,
        projectId,
        rfiId: id,
        ownerOrgId: caller.orgId,
        createdBy: caller.userId,
      });
      await grants.grant(
        tx,
        { userId: caller.userId },
        {
          recordType: RFI_ANSWER_RECORD_TYPE,
          recordId: holder,
          orgId: caller.orgId,
          grantRole: 'originator',
        },
      );
      return { id: holder };
    });
  }

  /** Takes a file off the answer being prepared. Returns what is left to delete from storage. */
  async removeAnswerFile(
    target: RfiTarget,
    attachmentId: string,
  ): Promise<readonly UncheckedObject[]> {
    const { repository, logger } = this.dependencies;
    const { caller, projectId, id } = target;
    return this.inScope(caller, projectId, async (tx) => {
      await repository.lock(tx, id);
      const rfi = await this.assertMay(tx, target, 'answer');
      if (!stateAllows('answer', positionOf(rfi)) && rfi.state !== 'clarification_requested') {
        throw wrongState();
      }
      const holder = await repository.openAnswerFiles(tx, id, caller.orgId);
      const files = holder === undefined ? [] : await repository.answerFiles(tx, holder);
      if (!files.some((file) => file.id === attachmentId)) throw fileNotFound();
      const unchecked = await retireUpload(tx, attachmentId);
      logger.info({ projectId, rfiId: id, attachmentId }, 'RFI answer file removed');
      return unchecked;
    });
  }

  /** Gives the files of the answer to those who get the answer. Returns their place, if any. */
  private async shareAnswerFiles(
    tx: TenantTransaction,
    { caller, projectId }: RfiTarget,
    rfi: Rfi,
  ): Promise<string | undefined> {
    const { repository, grants } = this.dependencies;
    const holder = await repository.openAnswerFiles(tx, rfi.id, caller.orgId);
    if (holder === undefined) return undefined;
    // A file that would not travel with the answer holds it back, and is named.
    const files = await repository.answerFiles(tx, holder);
    const unfinished = files.find((file) => FILE_STILL_COMING.has(file.status));
    if (unfinished) throw filesBeingChecked(unfinished.filename);
    const refused = files.find((file) => file.status !== 'clean');
    if (refused) throw fileRefused(refused.filename);
    const give = (orgId: string, grantRole: 'addressee' | 'copy') =>
      grants.grant(
        tx,
        { userId: caller.userId },
        { recordType: RFI_ANSWER_RECORD_TYPE, recordId: holder, orgId, grantRole },
      );
    // A suspended company is given nothing new: the company that asked gets the files when it is
    // active again (the consumer for activations).
    const authors = await repository.authorsOf(tx, rfi.id);
    for (const orgId of authors) {
      const { signsIn } = await repository.isWorkingParty(tx, projectId, orgId);
      if (signsIn && orgId !== caller.orgId) await give(orgId, 'addressee');
    }
    for (const orgId of await readerCompanies(tx, projectId, rfi.disciplineCode)) {
      if (!authors.includes(orgId) && orgId !== caller.orgId) await give(orgId, 'copy');
    }
    return holder;
  }

  /** Number, due date and the other company's access, in the transaction that sends it. */
  private async issue(
    tx: TenantTransaction,
    { caller, projectId }: RfiTarget,
    rfi: Rfi,
    now: Date,
  ): Promise<Changes> {
    const { numbering, grants, calendar } = this.dependencies;
    await this.assertSomeoneToAnswer(tx, caller, projectId, rfi);
    const { formatted } = await numbering.allocateNumber(tx, {
      projectId,
      series: seriesOf(RFI_RECORD_TYPE),
    });
    await grants.grant(
      tx,
      { userId: caller.userId },
      {
        recordType: RFI_RECORD_TYPE,
        recordId: rfi.id,
        orgId: rfi.addressedOrgId,
        grantRole: 'addressee',
      },
    );
    // The client's side and the consultants read what was sent (ledger L-083): a `copy` grant,
    // which writes nothing. The two companies of the request hold their own already.
    const readers = await readerCompanies(tx, projectId, rfi.disciplineCode);
    for (const orgId of readers) {
      if (orgId === rfi.ownerOrgId || orgId === rfi.addressedOrgId) continue;
      await grants.grant(
        tx,
        { userId: caller.userId },
        { recordType: RFI_RECORD_TYPE, recordId: rfi.id, orgId, grantRole: 'copy' },
      );
    }
    return {
      state: 'open',
      ref: formatted,
      sentAt: now,
      dueOn: dueAfter(await calendar(tx), now, rfi.answerDays),
    };
  }

  private async assertSomeoneToAnswer(
    tx: TenantTransaction,
    caller: RfiCaller,
    projectId: string,
    rfi: Rfi,
  ): Promise<void> {
    const party = await this.dependencies.repository.isWorkingParty(
      tx,
      projectId,
      rfi.addressedOrgId,
    );
    const people = party.signsIn
      ? await peopleOfCompany(tx, {
          tenantId: caller.tenantId,
          projectId,
          organisationId: rfi.addressedOrgId,
        })
      : [];
    const mayAnswer = people.some(
      (principal) =>
        principal.suspended !== true && rfiAccess(principal, projectId).mayRespond(rfi),
    );
    if (!mayAnswer) throw nobodyToAnswer();
  }

  /** A new company to ask: its own time to answer, and the access the one that left had. */
  private async redirect(
    tx: TenantTransaction,
    { caller, projectId }: RfiTarget,
    rfi: Rfi,
    { addressedOrganisationId }: RedirectRfiRequest,
    now: Date,
  ): Promise<Step> {
    const { grants, calendar } = this.dependencies;
    if (addressedOrganisationId === rfi.ownerOrgId) throw badReference('company asked');
    await this.assertSomeoneToAnswer(tx, caller, projectId, {
      ...rfi,
      addressedOrgId: addressedOrganisationId,
    });
    const actor = { userId: caller.userId };
    const record = {
      recordType: RFI_RECORD_TYPE,
      recordId: rfi.id,
      orgId: addressedOrganisationId,
    };
    return {
      set: {
        state: 'open',
        addressedOrgId: addressedOrganisationId,
        dueOn: dueAfter(await calendar(tx), now, rfi.answerDays),
        clarificationAskedAt: null,
        pausedDays: 0,
      },
      // It may have read the request until now; a company holds one role on a record.
      after: async () => {
        await grants.revoke(tx, actor, record);
        await grants.grant(tx, actor, { ...record, grantRole: 'addressee' });
      },
    };
  }

  /** The record under lock, when the caller may run the command on the version they saw. */
  private async locked(
    tx: TenantTransaction,
    target: RfiTarget,
    action: RfiAction,
    expectedRowVersion: number,
  ): Promise<Rfi> {
    await this.dependencies.repository.lock(tx, target.id);
    const rfi = await this.assertMay(tx, target, action);
    if (rfi.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, rfi.rowVersion);
    }
    if (!stateAllows(action, positionOf(rfi))) {
      // The one refusal a person can do something about.
      throw rfi.toBeSentAgain && action === 'reply' ? addresseeGone() : wrongState();
    }
    return rfi;
  }

  private async write(
    tx: TenantTransaction,
    caller: RfiCaller,
    id: string,
    set: Changes,
  ): Promise<void> {
    await tx
      .update(rfis)
      .set({ ...set, updatedBy: caller.userId, updatedAt: this.dependencies.clock.now() })
      .where(eq(rfis.id, id));
  }

  private inScope<T>(
    caller: RfiCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      work,
    );
  }

  private async visible(
    tx: TenantTransaction,
    projectId: string,
    access: RfiAccess,
    id: string,
  ): Promise<Rfi> {
    const rfi = await this.dependencies.repository.find(tx, projectId, id);
    if (rfi === null || !access.mayView(rfi)) throw notFound();
    return rfi;
  }

  /** Every id in the body names something of this project. Returns the location's path. */
  private async checkReferences(
    tx: TenantTransaction,
    projectId: string,
    ownerOrgId: string,
    fields: {
      readonly addressedOrganisationId: string;
      readonly locationNodeId?: string | null | undefined;
      readonly subcontractorOrganisationId?: string | null | undefined;
    },
  ): Promise<string | null> {
    const { repository } = this.dependencies;
    const { addressedOrganisationId, locationNodeId, subcontractorOrganisationId } = fields;
    const addressed = await repository.isWorkingParty(tx, projectId, addressedOrganisationId);
    if (addressedOrganisationId === ownerOrgId || !addressed.signsIn) {
      throw badReference('company asked');
    }
    if (subcontractorOrganisationId) {
      const appointed = await repository.appointedSubcontractors(tx, projectId, ownerOrgId);
      if (!appointed.has(subcontractorOrganisationId)) throw badReference('subcontractor');
    }
    if (!locationNodeId) return null;
    const path = await repository.locationPath(tx, projectId, locationNodeId);
    if (path === null) throw badReference('location');
    return path;
  }

  private async record(
    tx: TenantTransaction,
    caller: RfiCaller,
    action: string,
    before: Rfi | null,
    after: Rfi,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: RFI_RECORD_TYPE,
      recordId: after.id,
      ...(before === null ? {} : { before: snapshot(before) }),
      after: snapshot(after),
    });
  }
}

const definedOnly = <T extends object>(input: T) =>
  Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<T>;

function assertCriticalPath(input: {
  readonly criticalPath?: boolean | undefined;
  readonly blockedDescription?: string | null | undefined;
  readonly blockedFrom?: string | null | undefined;
}): void {
  if (input.criticalPath && !(input.blockedDescription && input.blockedFrom)) {
    throw criticalPathIncomplete();
  }
}

/** A field not sent stays; one sent as null is cleared. */
const keptOr = <T>(sent: T | undefined, stored: T): T => (sent === undefined ? stored : sent);

/** The columns a create or a change writes; a field not sent stays as it is. */
function columnsOf(input: UpdateRfiRequest): Changes {
  const { addressedOrganisationId, subcontractorOrganisationId, ...same } = input;
  return definedOnly({
    ...same,
    addressedOrgId: addressedOrganisationId,
    subcontractorOrgId: subcontractorOrganisationId,
  }) as Changes;
}
