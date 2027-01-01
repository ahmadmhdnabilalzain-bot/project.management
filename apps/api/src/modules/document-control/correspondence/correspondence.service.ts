import { randomUUID } from 'node:crypto';
import {
  ACKNOWLEDGEMENT_DAYS,
  correspondenceChangedV1,
  type CORRESPONDENCE_CHANGES,
  type CorrespondenceAction,
  type CorrespondenceParties,
  type CreateCorrespondenceRequest,
  isInstruction,
  type ListCorrespondenceQuery,
  type StateCorrespondenceEffectRequest,
  type UpdateCorrespondenceRequest,
  type VoidCorrespondenceRequest,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../../platform/calendar/working-calendar.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import { correspondence } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { seriesOf } from '../document-control.numbering.js';
import { peopleOfCompany } from '../people-of-company.js';
import { dueAfter } from '../rfis/domain/rfi-rules.js';
import { readerCompanies } from '../submittals/submittal-readers.js';
import {
  badReference,
  filesNotReady,
  instructionNeedsDiscipline,
  nobodyToReceive,
  notAllowed,
  notFound,
  notInstructable,
  replyByPassed,
  wrongState,
} from './correspondence.errors.js';
import { positionOf } from './correspondence.mapper.js';
import type {
  Correspondence,
  CorrespondenceAccess,
  CorrespondenceCaller,
  CorrespondenceThread,
} from './correspondence.model.js';
import type {
  CorrespondenceListRow,
  CorrespondenceRepository,
} from './correspondence.repository.js';
import { mayReceiveSomething } from './correspondence.resource.js';
import { CORRESPONDENCE_RECORD_TYPE } from './correspondence.schema.js';
import {
  CORRESPONDENCE_RULES,
  kindsOf,
  mayReceiveInstruction,
  stateAllows,
} from './domain/correspondence-rules.js';

/** The numbering series of each kind is the one document control registers under this name. */
const NUMBERED_AS = {
  engineer_instruction: 'instruction_ei',
  architect_instruction: 'instruction_ai',
  letter: 'letter',
  memo: 'site_memo',
} as const;

/** Rows read per query while a page is filled; above the largest page. */
const BATCH = 200;

type Changes = Partial<typeof correspondence.$inferInsert>;
type Change = (typeof CORRESPONDENCE_CHANGES)[number];

/** What a command takes beside the record. */
export type CorrespondenceCommand =
  | { readonly action: 'send' | 'acknowledge' | 'close' }
  | { readonly action: 'stateEffect'; readonly input: StateCorrespondenceEffectRequest }
  | { readonly action: 'void'; readonly input: VoidCorrespondenceRequest };

export interface CorrespondenceTarget {
  readonly caller: CorrespondenceCaller;
  readonly projectId: string;
  readonly access: CorrespondenceAccess;
  readonly id: string;
}

export interface CorrespondenceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: CorrespondenceRepository;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly calendar: (tx: TenantTransaction) => Promise<WorkingCalendar>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

const CHANGE_OF = {
  send: 'sent',
  acknowledge: 'acknowledged',
  stateEffect: 'effect_stated',
  close: 'closed',
  void: 'voided',
} as const satisfies Record<CorrespondenceCommand['action'], Change>;

const AUDIT_OF = {
  send: 'correspondence.send',
  acknowledge: 'correspondence.acknowledge',
  stateEffect: 'correspondence.effect_state',
  close: 'correspondence.close',
  void: 'correspondence.void',
} as const satisfies Record<CorrespondenceCommand['action'], string>;

/** The audit log keeps what moved, never the words. */
const snapshot = (record: Correspondence) => ({
  state: record.state,
  kind: record.kind,
  ref: record.ref,
  addressedOrgId: record.addressedOrgId,
  copyOrgIds: record.copyOrgIds,
  costEffect: record.costEffect,
  timeEffect: record.timeEffect,
  rowVersion: record.rowVersion,
});

/** The fields of a draft as they will stand, whether it is new or being changed. */
interface Draft {
  readonly kind: Correspondence['kind'];
  readonly toOrganisationId: string;
  readonly disciplineCode: string | null;
  readonly copyToOrganisationIds: readonly string[];
  readonly repliesToId: string | null;
  readonly replyBy: string | null;
  readonly locationNodeId: string | null;
}

/** An instruction, letter or memo: drafted, sent, confirmed, answered and closed. */
export class CorrespondenceService {
  constructor(private readonly dependencies: CorrespondenceDependencies) {}

  async createIn(
    tx: TenantTransaction,
    caller: CorrespondenceCaller,
    projectId: string,
    access: CorrespondenceAccess,
    input: CreateCorrespondenceRequest,
  ): Promise<CorrespondenceThread> {
    const { grants, clock, logger } = this.dependencies;
    const draft: Draft = {
      kind: input.kind,
      toOrganisationId: input.toOrganisationId,
      disciplineCode: input.disciplineCode ?? null,
      copyToOrganisationIds: input.copyToOrganisationIds ?? [],
      repliesToId: input.repliesToId ?? null,
      replyBy: input.replyBy ?? null,
      locationNodeId: input.locationNodeId ?? null,
    };
    const { locationPath, copyOrgIds } = await this.checkDraft(tx, projectId, caller.orgId, draft);
    const allowed = access.mayCreate({
      ownerOrgId: caller.orgId,
      addressedOrgId: draft.toOrganisationId,
      disciplineCode: draft.disciplineCode,
      locationPath,
    });
    if (!allowed) throw notAllowed();
    const id = randomUUID();
    const at = clock.now();
    // No `RETURNING`: the row is hidden even from its inserter until the originator grant exists.
    await tx.insert(correspondence).values({
      ...(columnsOf(input) as typeof correspondence.$inferInsert),
      kind: input.kind,
      copyOrgIds,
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
      {
        recordType: CORRESPONDENCE_RECORD_TYPE,
        recordId: id,
        orgId: caller.orgId,
        grantRole: 'originator',
      },
    );
    const created = await this.visible(tx, projectId, access, id);
    await this.record(tx, caller, 'correspondence.create', null, created);
    logger.info({ projectId, correspondenceId: id }, 'Correspondence draft created');
    return this.thread(tx, created);
  }

  /** Reading it stamps the recipient's first view, once. */
  async get({
    caller,
    projectId,
    access,
    id,
  }: CorrespondenceTarget): Promise<CorrespondenceThread> {
    return this.inScope(caller, projectId, async (tx) => {
      let record = await this.visible(tx, projectId, access, id);
      const isUnseen = record.firstViewedAt === null && record.state === 'sent';
      // A suspended person reads and writes nothing, so leaves no receipt either.
      if (isUnseen && access.mayAcknowledge(record)) {
        await this.dependencies.repository.lock(tx, id);
        record = await this.visible(tx, projectId, access, id);
        if (record.firstViewedAt === null && record.state === 'sent') {
          await tx
            .update(correspondence)
            .set({ firstViewedAt: this.dependencies.clock.now() })
            .where(eq(correspondence.id, id));
          record = await this.visible(tx, projectId, access, id);
        }
      }
      return this.thread(tx, record);
    });
  }

  private async thread(
    tx: TenantTransaction,
    record: Correspondence,
  ): Promise<CorrespondenceThread> {
    const { repository } = this.dependencies;
    const repliesTo =
      record.repliesToId === null ? null : await repository.linkedById(tx, record.repliesToId);
    return { record, repliesTo, replies: await repository.repliesTo(tx, record.id) };
  }

  /** Who the caller can write to, and the kinds its company writes. */
  async parties(caller: CorrespondenceCaller, projectId: string): Promise<CorrespondenceParties> {
    const { repository } = this.dependencies;
    return this.inScope(caller, projectId, async (tx) => {
      const working = await repository.workingCompanies(tx, projectId);
      const companies: CorrespondenceParties['companies'] = [];
      // In turn: one connection, and a project has a handful of companies.
      for (const [organisationId, { name, partyTypes }] of working) {
        if (organisationId === caller.orgId) continue;
        if (!(await this.hasReceiver(tx, caller.tenantId, projectId, organisationId))) continue;
        companies.push({
          organisationId,
          name,
          mayBeInstructed: mayReceiveInstruction(partyTypes),
        });
      }
      return { companies, kinds: kindsOf(working.get(caller.orgId)?.partyTypes ?? []) };
    });
  }

  /** Rows the policy hides are skipped, so a page is short only when the log ends. */
  async list(
    caller: CorrespondenceCaller,
    projectId: string,
    access: CorrespondenceAccess,
    query: Omit<ListCorrespondenceQuery, 'cursor'>,
    from?: InstantPosition,
  ): Promise<{ readonly items: readonly Correspondence[]; readonly next: InstantPosition | null }> {
    const { repository, clock } = this.dependencies;
    const { limit } = query;
    return this.inScope(caller, projectId, async (tx) => {
      const visible: CorrespondenceListRow[] = [];
      let after = from;
      for (;;) {
        const page = await repository.page(tx, projectId, {
          kinds: query['filter[kind]'],
          states: query['filter[state]'],
          lateOn: query['filter[late]'] === 'true' ? dubaiDateOf(clock.now()) : undefined,
          waitingOn: query['filter[waitingOn]'] === 'me' ? caller.orgId : undefined,
          effect: query['filter[effect]'],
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
    target: CorrespondenceTarget,
    expectedRowVersion: number,
    input: UpdateCorrespondenceRequest,
  ): Promise<CorrespondenceThread> {
    const { caller, projectId, access } = target;
    return this.inScope(caller, projectId, async (tx) => {
      const before = await this.locked(tx, target, 'edit', expectedRowVersion);
      const draft = draftAfter(before, input);
      const { locationPath, copyOrgIds } = await this.checkDraft(
        tx,
        projectId,
        before.ownerOrgId,
        draft,
      );
      const moved = { ...before, disciplineCode: draft.disciplineCode, locationPath };
      if (!access.mayEdit(moved)) throw notAllowed();
      await this.write(tx, caller, before.id, { ...columnsOf(input), copyOrgIds });
      const saved = await this.visible(tx, projectId, access, before.id);
      await this.record(tx, caller, 'correspondence.update', before, saved);
      return this.thread(tx, saved);
    });
  }

  /** May this caller run this command? Also asked before a stored answer is replayed to them. */
  async assertMay(
    tx: TenantTransaction,
    { projectId, access, id }: CorrespondenceTarget,
    action: CorrespondenceAction,
  ): Promise<Correspondence> {
    const record = await this.visible(tx, projectId, access, id);
    if (!access[CORRESPONDENCE_RULES[action].right](record)) throw notAllowed();
    return record;
  }

  /** One command, inside the caller's scoped transaction (the idempotency one). */
  async runIn(
    tx: TenantTransaction,
    target: CorrespondenceTarget,
    expectedRowVersion: number,
    command: CorrespondenceCommand,
  ): Promise<CorrespondenceThread> {
    const { logger } = this.dependencies;
    const { caller, projectId, access, id } = target;
    // A reply moves two records; the one answered is locked first, as everywhere in a thread.
    if (command.action === 'send') await this.lockAnswered(tx, projectId, access, id);
    const before = await this.locked(tx, target, command.action, expectedRowVersion);
    await this.write(tx, caller, id, await this.changesOf(tx, target, before, command));
    if (command.action === 'send') await this.markAnswered(tx, target, before);
    const after = await this.visible(tx, projectId, access, id);
    await this.record(tx, caller, AUDIT_OF[command.action], before, after);
    await this.announce(tx, caller, after, CHANGE_OF[command.action]);
    logger.info(
      { projectId, correspondenceId: id, action: command.action },
      'Correspondence moved',
    );
    return this.thread(tx, after);
  }

  private async changesOf(
    tx: TenantTransaction,
    target: CorrespondenceTarget,
    record: Correspondence,
    command: CorrespondenceCommand,
  ): Promise<Changes> {
    const now = this.dependencies.clock.now();
    switch (command.action) {
      case 'send':
        return this.send(tx, target, record, now);
      case 'acknowledge':
        return { state: 'acknowledged', acknowledgedAt: now, acknowledgedBy: target.caller.userId };
      case 'stateEffect':
        return { costEffect: command.input.costEffect, timeEffect: command.input.timeEffect };
      case 'close':
        return { state: 'closed', closedAt: now };
      case 'void':
        return { state: 'voided', voidReason: command.input.reason };
    }
  }

  /** Number, date and everybody's access, in the transaction that sends it. */
  private async send(
    tx: TenantTransaction,
    { caller, projectId }: CorrespondenceTarget,
    record: Correspondence,
    now: Date,
  ): Promise<Changes> {
    const { repository, numbering, grants, calendar } = this.dependencies;
    // Checked again: a company may have left, and a day may have passed, since it was written.
    await this.checkDraft(tx, projectId, record.ownerOrgId, draftOf(record));
    if (!(await this.hasReceiver(tx, caller.tenantId, projectId, record.addressedOrgId))) {
      throw nobodyToReceive();
    }
    if (record.replyBy !== null && record.replyBy < dubaiDateOf(now)) throw replyByPassed();
    const unready = (await repository.files(tx, record.id)).find((file) => file.status !== 'clean');
    if (unready) throw filesNotReady(unready.filename);
    const { formatted } = await numbering.allocateNumber(tx, {
      projectId,
      series: seriesOf(NUMBERED_AS[record.kind]),
    });
    const give = (orgId: string, grantRole: 'addressee' | 'copy') =>
      grants.grant(
        tx,
        { userId: caller.userId },
        { recordType: CORRESPONDENCE_RECORD_TYPE, recordId: record.id, orgId, grantRole },
      );
    await give(record.addressedOrgId, 'addressee');
    // An instruction is a record of the project, so the client's side and the consultants read it
    // (ledger L-083). A letter is read by the companies it names and no other.
    const readers = isInstruction(record.kind)
      ? await readerCompanies(tx, projectId, record.disciplineCode)
      : [];
    const copies = new Set([...record.copyOrgIds, ...readers]);
    copies.delete(record.ownerOrgId);
    copies.delete(record.addressedOrgId);
    for (const orgId of copies) await give(orgId, 'copy');
    return {
      state: 'sent',
      ref: formatted,
      sentAt: now,
      acknowledgeBy: dueAfter(await calendar(tx), now, ACKNOWLEDGEMENT_DAYS),
    };
  }

  private async lockAnswered(
    tx: TenantTransaction,
    projectId: string,
    access: CorrespondenceAccess,
    id: string,
  ): Promise<void> {
    const record = await this.visible(tx, projectId, access, id);
    if (record.repliesToId !== null) {
      await this.dependencies.repository.lock(tx, record.repliesToId);
    }
  }

  /**
   * A record sent to the company that wrote to us answers what it wrote. Nobody answers what they
   * have not received, so it also confirms receipt.
   */
  private async markAnswered(
    tx: TenantTransaction,
    { caller, projectId }: CorrespondenceTarget,
    reply: Correspondence,
  ): Promise<void> {
    if (reply.repliesToId === null) return;
    const answered = await this.dependencies.repository.find(tx, projectId, reply.repliesToId);
    const isAnswer =
      answered !== null &&
      answered.addressedOrgId === caller.orgId &&
      answered.ownerOrgId === reply.addressedOrgId &&
      (answered.state === 'sent' || answered.state === 'acknowledged');
    if (!isAnswer) return;
    await this.write(tx, caller, answered.id, {
      state: 'replied',
      ...(answered.state === 'sent'
        ? { acknowledgedAt: this.dependencies.clock.now(), acknowledgedBy: caller.userId }
        : {}),
    });
    const after = await this.dependencies.repository.find(tx, projectId, answered.id);
    if (after === null) throw new Error('The record just answered cannot be read back.');
    await this.record(tx, caller, 'correspondence.reply', answered, after);
  }

  private async announce(
    tx: TenantTransaction,
    caller: CorrespondenceCaller,
    record: Correspondence,
    change: Change,
  ): Promise<void> {
    await this.dependencies.outbox.emit(tx, correspondenceChangedV1, {
      aggregateId: record.id,
      aggregateVersion: record.rowVersion,
      projectId: record.projectId,
      actor: { type: 'user', id: caller.userId },
      payload: { correspondence_id: record.id, change, acting_org_id: caller.orgId },
    });
  }

  /** Whether somebody of the company can confirm receipt. */
  private async hasReceiver(
    tx: TenantTransaction,
    tenantId: string,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const people = await peopleOfCompany(tx, { tenantId, projectId, organisationId });
    return people.some((person) => mayReceiveSomething(person, projectId));
  }

  /**
   * What a draft may name: companies that work on the project, a contractor for an instruction, a
   * location of the project, and a record of a thread the writer's company is part of.
   */
  private async checkDraft(
    tx: TenantTransaction,
    projectId: string,
    ownerOrgId: string,
    draft: Draft,
  ): Promise<{ readonly locationPath: string | null; readonly copyOrgIds: string[] }> {
    const { repository } = this.dependencies;
    const working = await repository.workingCompanies(tx, projectId);
    const to = working.get(draft.toOrganisationId);
    if (draft.toOrganisationId === ownerOrgId || to === undefined) {
      throw badReference('company written to');
    }
    const writes = kindsOf(working.get(ownerOrgId)?.partyTypes ?? []);
    if (!writes.includes(draft.kind)) throw notAllowed();
    if (isInstruction(draft.kind)) {
      if (!mayReceiveInstruction(to.partyTypes)) throw notInstructable();
      if (draft.disciplineCode === null) throw instructionNeedsDiscipline();
    }
    const copyOrgIds = [...new Set(draft.copyToOrganisationIds)];
    const isStranger = (id: string) =>
      id === ownerOrgId || id === draft.toOrganisationId || !working.has(id);
    if (copyOrgIds.some(isStranger)) throw badReference('company copied to');
    if (draft.repliesToId !== null) await this.checkThread(tx, projectId, ownerOrgId, draft);
    if (draft.locationNodeId === null) return { locationPath: null, copyOrgIds };
    const locationPath = await repository.locationPath(tx, projectId, draft.locationNodeId);
    if (locationPath === null) throw badReference('location');
    return { locationPath, copyOrgIds };
  }

  /** The record answered was sent between the writer and the company now written to. */
  private async checkThread(
    tx: TenantTransaction,
    projectId: string,
    ownerOrgId: string,
    draft: Draft,
  ): Promise<void> {
    const answered =
      draft.repliesToId === null
        ? null
        : await this.dependencies.repository.find(tx, projectId, draft.repliesToId);
    const isBetweenTheTwo =
      answered !== null &&
      answered.state !== 'draft' &&
      answered.state !== 'voided' &&
      ((answered.ownerOrgId === ownerOrgId && answered.addressedOrgId === draft.toOrganisationId) ||
        (answered.addressedOrgId === ownerOrgId && answered.ownerOrgId === draft.toOrganisationId));
    if (!isBetweenTheTwo) throw badReference('record answered');
  }

  /** The record under lock, when the caller may run the command on the version they saw. */
  private async locked(
    tx: TenantTransaction,
    target: CorrespondenceTarget,
    action: CorrespondenceAction,
    expectedRowVersion: number,
  ): Promise<Correspondence> {
    await this.dependencies.repository.lock(tx, target.id);
    const record = await this.assertMay(tx, target, action);
    if (record.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, record.rowVersion);
    }
    if (!stateAllows(action, positionOf(record))) throw wrongState();
    return record;
  }

  private async write(
    tx: TenantTransaction,
    caller: CorrespondenceCaller,
    id: string,
    set: Changes,
  ): Promise<void> {
    await tx
      .update(correspondence)
      .set({ ...set, updatedBy: caller.userId, updatedAt: this.dependencies.clock.now() })
      .where(eq(correspondence.id, id));
  }

  private inScope<T>(
    caller: CorrespondenceCaller,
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
    access: CorrespondenceAccess,
    id: string,
  ): Promise<Correspondence> {
    const record = await this.dependencies.repository.find(tx, projectId, id);
    if (record === null || !access.mayView(record)) throw notFound();
    return record;
  }

  private async record(
    tx: TenantTransaction,
    caller: CorrespondenceCaller,
    action: string,
    before: Correspondence | null,
    after: Correspondence,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: CORRESPONDENCE_RECORD_TYPE,
      recordId: after.id,
      ...(before === null ? {} : { before: snapshot(before) }),
      after: snapshot(after),
    });
  }
}

const draftOf = (record: Correspondence): Draft => ({
  kind: record.kind,
  toOrganisationId: record.addressedOrgId,
  disciplineCode: record.disciplineCode,
  copyToOrganisationIds: record.copyOrgIds,
  repliesToId: record.repliesToId,
  replyBy: record.replyBy,
  locationNodeId: record.locationNodeId,
});

/** A field not sent stays; one sent as null is cleared. */
const keptOr = <T>(sent: T | undefined, stored: T): T => (sent === undefined ? stored : sent);

function draftAfter(record: Correspondence, input: UpdateCorrespondenceRequest): Draft {
  const before = draftOf(record);
  return {
    kind: before.kind,
    toOrganisationId: keptOr(input.toOrganisationId, before.toOrganisationId),
    disciplineCode: keptOr(input.disciplineCode, before.disciplineCode),
    copyToOrganisationIds: keptOr(input.copyToOrganisationIds, before.copyToOrganisationIds),
    repliesToId: keptOr(input.repliesToId, before.repliesToId),
    replyBy: keptOr(input.replyBy, before.replyBy),
    locationNodeId: keptOr(input.locationNodeId, before.locationNodeId),
  };
}

/** The columns a create or a change writes; a field not sent stays as it is. */
function columnsOf(input: UpdateCorrespondenceRequest): Changes {
  const { toOrganisationId, copyToOrganisationIds: _copies, ...same } = input;
  return Object.fromEntries(
    Object.entries({ ...same, addressedOrgId: toOrganisationId }).filter(
      ([, value]) => value !== undefined,
    ),
  ) as Changes;
}
