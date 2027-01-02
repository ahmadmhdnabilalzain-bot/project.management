/**
 * Talking on a record (ADR-0020 D3a): a shared thread for everyone who sees the record, and one
 * internal thread for each company. Who sees a thread follows the record, asked on every request;
 * which company reads an internal one is row security's answer. The reach rule of direct messages
 * does not apply: formal talk is never blocked by it.
 */
import { randomUUID } from 'node:crypto';
import {
  chatThreadMessagePostedV1,
  CHAT_THREAD_SCOPES,
  CHAT_UNREAD_CAP,
  type ChatRecordType,
  type ChatThread,
  type ChatThreadMessage,
  type ChatThreadMessageListResponse,
  type ChatThreadScope,
  type ListMessagesQuery,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { chatNotFound } from './chat.errors.js';
import type { ChatKeys } from './chat.keys.js';
import { sealEntry } from './chat.ledger.js';
import { sendLimits, takeFromLimits } from './chat.limits.js';
import type { NewMessage } from './chat.messages.js';
import type { ChatViewer } from './chat.model.js';
import {
  appendToThread,
  findThread,
  findThreadMessage,
  lastReadOf,
  lockThread,
  markThreadRead,
  selectThreadMessages,
  tablesOf,
  type ThreadMessageRow,
  type ThreadOfRecord,
} from './chat.thread.repository.js';
import type { DiscussableRecords } from '../../platform/discussions/discussable-records.js';

export interface ThreadDeps {
  readonly records: DiscussableRecords;
  readonly keys: ChatKeys;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: () => Date;
}

export interface RecordRef {
  readonly recordType: ChatRecordType;
  readonly recordId: string;
}

export interface ThreadRef extends RecordRef {
  readonly scope: ChatThreadScope;
}

const threadOf = ({ recordType, recordId, scope }: ThreadRef): ThreadOfRecord => ({
  tables: tablesOf(scope),
  recordType,
  recordId,
});

const toMessage = ({ message, body, ...sender }: ThreadMessageRow): ChatThreadMessage => {
  // Nothing removes a text yet: a missing one is a fault to be seen, not an empty message.
  if (body === null) throw new Error(`Thread message ${message.id} has no text.`);
  return {
    ...sender,
    id: message.id,
    seq: message.seq,
    changeNo: message.changeNo,
    senderUserId: message.senderUserId,
    clientMsgId: message.clientMsgId,
    body,
    createdAt: message.createdAt.toISOString(),
    clientCreatedAt: message.clientCreatedAt?.toISOString() ?? null,
  };
};

/** A device's clock may run ahead; what it says is kept, but never later than the server's. */
const clamped = (client: string | undefined, now: Date): Date | null =>
  client === undefined ? null : new Date(Math.min(Date.parse(client), now.getTime()));

export class ChatThreads {
  constructor(private readonly deps: ThreadDeps) {}

  /** A record the caller does not see answers like one that is not there. */
  async assertSees(
    tx: TenantTransaction,
    viewer: ChatViewer,
    { recordType, recordId }: RecordRef,
  ): Promise<void> {
    const record = this.deps.records.get(recordType);
    if (record === undefined || !(await record.canView(tx, viewer, recordId))) {
      throw chatNotFound();
    }
  }

  async summaries(
    tx: TenantTransaction,
    viewer: ChatViewer,
    record: RecordRef,
  ): Promise<ChatThread[]> {
    await this.assertSees(tx, viewer, record);
    const found: ChatThread[] = [];
    // One after the other: a transaction has one connection.
    for (const scope of CHAT_THREAD_SCOPES) {
      found.push(await this.summary(tx, viewer, { ...record, scope }));
    }
    return found;
  }

  async list(
    tx: TenantTransaction,
    viewer: ChatViewer,
    ref: ThreadRef,
    { limit, before, changedAfter }: ListMessagesQuery,
  ): Promise<ChatThreadMessageListResponse> {
    await this.assertSees(tx, viewer, ref);
    const of = threadOf(ref);
    const thread = await findThread(tx, of);
    if (thread === undefined) return { items: [], more: false };
    const selection = changedAfter === undefined ? { before } : { changedAfter };
    const { rows, more } = await selectThreadMessages(tx, of.tables, thread.id, selection, limit);
    return { items: rows.map(toMessage), more };
  }

  async post(
    tx: TenantTransaction,
    viewer: ChatViewer,
    ref: ThreadRef,
    input: NewMessage,
  ): Promise<ChatThreadMessage> {
    await this.assertSees(tx, viewer, ref);
    // The client and the consultants read the shared thread: no amount goes into it (L-062).
    if (ref.scope === 'shared') this.deps.moneyGuard.checkAll({ body: input.body });
    const of = threadOf(ref);
    const { thread, created } = await lockThread(tx, viewer, of);
    const now = this.deps.clock();
    await takeFromLimits(tx, viewer, sendLimits(viewer.userId, thread.id), now);
    const key = await this.deps.keys.current(tx, viewer.tenantId);
    const messageId = randomUUID();
    const sealed = sealEntry(thread, key, {
      messageId,
      revNo: 0,
      senderUserId: viewer.userId,
      body: input.body,
      at: now,
    });
    await appendToThread(tx, viewer, of.tables, thread, {
      ...sealed,
      messageId,
      clientMsgId: input.clientMsgId,
      body: input.body,
      at: now,
      clientCreatedAt: clamped(input.clientCreatedAt, now),
      macKeyId: key.id,
    });
    await markThreadRead(tx, viewer, of.tables, thread.id, thread.nextSeq);
    await this.deps.outbox.emit(tx, chatThreadMessagePostedV1, {
      aggregateId: messageId,
      aggregateVersion: 1,
      projectId: viewer.projectId,
      actor: { type: 'user', id: viewer.userId },
      payload: {
        recordType: ref.recordType,
        recordId: ref.recordId,
        scope: ref.scope,
        messageId,
        seq: thread.nextSeq,
        senderUserId: viewer.userId,
        senderParticipantId: viewer.participantId,
      },
    });
    if (created) {
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: viewer.userId,
        action: 'chat.thread_created',
        recordType: 'chat_thread',
        recordId: thread.id,
        after: { scope: ref.scope, recordType: ref.recordType, recordId: ref.recordId },
      });
    }
    return this.get(tx, ref, messageId);
  }

  /** A message of the thread, as it reads now. The caller has been checked for the record. */
  async get(tx: TenantTransaction, ref: ThreadRef, messageId: string): Promise<ChatThreadMessage> {
    const of = threadOf(ref);
    const thread = await findThread(tx, of);
    const message = thread && (await findThreadMessage(tx, of.tables, thread.id, messageId));
    if (message === undefined) throw chatNotFound();
    return toMessage(message);
  }

  /** Records how far the caller has read, never past what has been written. */
  async read(
    tx: TenantTransaction,
    viewer: ChatViewer,
    ref: ThreadRef,
    lastReadSeq: number,
  ): Promise<ChatThread> {
    await this.assertSees(tx, viewer, ref);
    const of = threadOf(ref);
    const thread = await findThread(tx, of);
    if (thread !== undefined) {
      const upTo = Math.min(lastReadSeq, thread.nextSeq - 1);
      await markThreadRead(tx, viewer, of.tables, thread.id, upTo);
    }
    return this.summary(tx, viewer, ref);
  }

  private async summary(
    tx: TenantTransaction,
    viewer: ChatViewer,
    ref: ThreadRef,
  ): Promise<ChatThread> {
    const of = threadOf(ref);
    const thread = await findThread(tx, of);
    const lastSeq = thread ? thread.nextSeq - 1 : 0;
    const lastReadSeq = thread ? await lastReadOf(tx, viewer, of.tables, thread.id) : 0;
    const unread = lastSeq - lastReadSeq;
    return {
      scope: ref.scope,
      lastSeq,
      lastMessageAt: thread?.lastMessageAt?.toISOString() ?? null,
      lastReadSeq,
      unread: Math.min(unread, CHAT_UNREAD_CAP),
      unreadCapped: unread > CHAT_UNREAD_CAP,
      lastChangeNo: thread ? thread.nextChangeNo - 1 : 0,
    };
  }
}
