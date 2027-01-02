import { randomUUID } from 'node:crypto';
import {
  ACKNOWLEDGEMENT_DAYS,
  correspondenceChangedV1,
  type CORRESPONDENCE_CHANGES,
  type CorrespondenceAction,
  type CreateCorrespondenceRequest,
  isInstruction,
  type StateCorrespondenceEffectRequest,
  type UpdateCorrespondenceRequest,
  type VoidCorrespondenceRequest,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../../platform/calendar/working-calendar.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import { correspondence } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { retireUpload } from '../../attachments/retire-upload.js';
import type { UncheckedObject } from '../../attachments/retired-objects.js';
import { seriesOf } from '../document-control.numbering.js';
import { dueAfter } from '../rfis/domain/rfi-rules.js';
import { readerCompanies } from '../submittals/submittal-readers.js';
import {
  type Changes,
  checkDraft,
  columnsOf,
  type Draft,
  draftAfter,
  draftOf,
} from './correspondence.drafts.js';
import {
  fileNotFound,
  filesNotReady,
  nobodyToReceive,
  notAllowed,
  replyByPassed,
  wrongState,
} from './correspondence.errors.js';
import { positionOf } from './correspondence.mapper.js';
import type {
  Correspondence,
  CorrespondenceAccess,
  CorrespondenceCaller,
  CorrespondenceTarget,
  CorrespondenceThread,
} from './correspondence.model.js';
import type { CorrespondenceReader } from './correspondence.reader.js';
import type { CorrespondenceRepository } from './correspondence.repository.js';
import { CORRESPONDENCE_RECORD_TYPE } from './correspondence.schema.js';
import { CORRESPONDENCE_RULES, stateAllows } from './domain/correspondence-rules.js';

/** The numbering series of each kind is the one document control registers under this name. */
const NUMBERED_AS = {
  engineer_instruction: 'instruction_ei',
  architect_instruction: 'instruction_ai',
  letter: 'letter',
  memo: 'site_memo',
} as const;

type Change = (typeof CORRESPONDENCE_CHANGES)[number];

/** What a command takes beside the record. */
export type CorrespondenceCommand =
  | { readonly action: 'send' | 'acknowledge' | 'close' }
  | { readonly action: 'stateEffect'; readonly input: StateCorrespondenceEffectRequest }
  | { readonly action: 'void'; readonly input: VoidCorrespondenceRequest };

export interface CorrespondenceDependencies {
  readonly reader: CorrespondenceReader;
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
    const { locationPath, copyOrgIds } = await checkDraft(
      this.dependencies.repository,
      tx,
      projectId,
      caller.orgId,
      access,
      draft,
    );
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
    const created = await this.dependencies.reader.visible(tx, projectId, access, id);
    await this.record(tx, caller, 'correspondence.create', null, created);
    logger.info({ projectId, correspondenceId: id }, 'Correspondence draft created');
    return this.dependencies.reader.thread(tx, access, created);
  }

  async update(
    target: CorrespondenceTarget,
    expectedRowVersion: number,
    input: UpdateCorrespondenceRequest,
  ): Promise<CorrespondenceThread> {
    const { caller, projectId, access } = target;
    return this.dependencies.reader.inScope(caller, projectId, async (tx) => {
      const before = await this.locked(tx, target, 'edit', expectedRowVersion);
      const draft = draftAfter(before, input);
      const { locationPath, copyOrgIds } = await checkDraft(
        this.dependencies.repository,
        tx,
        projectId,
        before.ownerOrgId,
        access,
        draft,
      );
      const moved = { ...before, disciplineCode: draft.disciplineCode, locationPath };
      if (!access.mayEdit(moved)) throw notAllowed();
      await this.write(tx, caller, before.id, { ...columnsOf(input), copyOrgIds });
      const saved = await this.dependencies.reader.visible(tx, projectId, access, before.id);
      await this.record(tx, caller, 'correspondence.update', before, saved);
      return this.dependencies.reader.thread(tx, access, saved);
    });
  }

  /** Takes a file off a draft. Returns what is left to delete from storage. */
  async removeFile(
    target: CorrespondenceTarget,
    attachmentId: string,
  ): Promise<readonly UncheckedObject[]> {
    const { repository, reader, logger } = this.dependencies;
    const { caller, projectId, id } = target;
    return reader.inScope(caller, projectId, async (tx) => {
      // The lock of `send`: a file is not taken off a record that is going out.
      await repository.lock(tx, id);
      const record = await this.assertMay(tx, target, 'edit');
      if (!stateAllows('edit', positionOf(record))) throw wrongState();
      const files = await repository.files(tx, id);
      if (!files.some((file) => file.id === attachmentId)) throw fileNotFound();
      const unchecked = await retireUpload(tx, attachmentId);
      logger.info({ projectId, correspondenceId: id, attachmentId }, 'Correspondence file removed');
      return unchecked;
    });
  }

  /** May this caller run this command? Also asked before a stored answer is replayed to them. */
  async assertMay(
    tx: TenantTransaction,
    { projectId, access, id }: CorrespondenceTarget,
    action: CorrespondenceAction,
  ): Promise<Correspondence> {
    const record = await this.dependencies.reader.visible(tx, projectId, access, id);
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
    const after = await this.dependencies.reader.visible(tx, projectId, access, id);
    await this.record(tx, caller, AUDIT_OF[command.action], before, after);
    await this.announce(tx, caller, after, CHANGE_OF[command.action]);
    logger.info(
      { projectId, correspondenceId: id, action: command.action },
      'Correspondence moved',
    );
    return this.dependencies.reader.thread(tx, access, after);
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
    target: CorrespondenceTarget,
    record: Correspondence,
    now: Date,
  ): Promise<Changes> {
    const { caller, projectId } = target;
    const { repository, numbering, grants, calendar } = this.dependencies;
    // Checked again: a company may have left, and a day may have passed, since it was written.
    await checkDraft(repository, tx, projectId, record.ownerOrgId, target.access, draftOf(record));
    if (
      !(await this.dependencies.reader.hasReceiver(
        tx,
        caller.tenantId,
        projectId,
        record.addressedOrgId,
      ))
    ) {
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
    // A company may hold a second part on the project that reads; the two named keep their own grant.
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
    const record = await this.dependencies.reader.visible(tx, projectId, access, id);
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
