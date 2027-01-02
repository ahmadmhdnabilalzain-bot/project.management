/** Reading, writing, changing and removing messages (ADR-0020 D2, D10). */
import { randomUUID } from 'node:crypto';
import {
  CHAT_EDIT_WINDOW_MINUTES,
  chatMessagePostedV1,
  type ChatMessage,
  type ChatMessageListResponse,
  type ListMessagesQuery,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/row-version.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { refuseAmountsTheReadersMayNotSee } from './chat.amounts.js';
import type { ChatConversations } from './chat.conversations.js';
import {
  chatForbidden,
  chatNotFound,
  conversationReadOnly,
  editWindowClosed,
  messageRemoved,
} from './chat.errors.js';
import type { ChatKeys, ChatMacKey } from './chat.keys.js';
import { appendEntry, sealEntry } from './chat.ledger.js';
import { sendLimits, takeFromLimits } from './chat.limits.js';
import {
  findMessage,
  insertMessage,
  type MessageView,
  selectMessages,
  updateMessage,
} from './chat.message.repository.js';
import type { ChatViewer } from './chat.model.js';
import { findMine, lockConversation, markRead, type ConversationRow } from './chat.repository.js';
import { stateMac } from './chat.seals.js';

export interface MessageDeps {
  readonly conversations: ChatConversations;
  readonly keys: ChatKeys;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: () => Date;
}

export interface NewMessage {
  readonly body: string;
  readonly clientMsgId: string;
  readonly clientCreatedAt?: string | undefined;
}

const toMessage = (row: MessageView): ChatMessage => ({
  id: row.id,
  conversationId: row.conversationId,
  seq: row.seq,
  changeNo: row.changeNo,
  senderUserId: row.senderUserId,
  senderName: row.senderName,
  clientMsgId: row.clientMsgId,
  body: row.deletedAt === null ? row.body : null,
  createdAt: row.createdAt.toISOString(),
  clientCreatedAt: row.clientCreatedAt?.toISOString() ?? null,
  editedAt: row.editedAt?.toISOString() ?? null,
  deletedAt: row.deletedAt?.toISOString() ?? null,
  rowVersion: row.rowVersion,
});

/** A device's clock may run ahead; what it says is kept, but never later than the server's. */
const clamped = (client: string | undefined, now: Date): Date | null =>
  client === undefined ? null : new Date(Math.min(Date.parse(client), now.getTime()));

export class ChatMessages {
  constructor(private readonly deps: MessageDeps) {}

  /** Refuses whoever is not in the conversation, before anything else is looked at. */
  async assertMember(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
  ): Promise<void> {
    if ((await findMine(tx, viewer, conversationId)) === undefined) throw chatNotFound();
  }

  async list(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    { limit, before, changedAfter }: ListMessagesQuery,
  ): Promise<ChatMessageListResponse> {
    await this.assertMember(tx, viewer, conversationId);
    const selection = changedAfter === undefined ? { before } : { changedAfter };
    const { rows, more } = await selectMessages(tx, conversationId, selection, limit);
    return { items: rows.map(toMessage), more };
  }

  async post(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    input: NewMessage,
  ): Promise<ChatMessage> {
    const conversation = await this.writable(tx, viewer, conversationId);
    await refuseAmountsTheReadersMayNotSee(tx, this.deps.moneyGuard, {
      conversationId,
      fields: { body: input.body },
    });
    const now = this.deps.clock();
    await takeFromLimits(tx, viewer, sendLimits(viewer.userId, conversationId), now);
    const key = await this.deps.keys.current(tx, viewer.tenantId);
    const messageId = randomUUID();
    const seq = conversation.nextSeq;
    const entry = {
      messageId,
      revNo: 0,
      senderUserId: viewer.userId,
      body: input.body,
      at: now,
    };
    const sealed = sealEntry(conversation, key, entry);
    await insertMessage(tx, {
      id: messageId,
      tenantId: viewer.tenantId,
      projectId: viewer.projectId,
      conversationId,
      seq,
      chainNo: sealed.chainNo,
      chainMac: sealed.chainMac,
      bodyMac: sealed.bodyMac,
      senderUserId: viewer.userId,
      senderParticipantId: viewer.participantId,
      clientMsgId: input.clientMsgId,
      createdAt: now,
      clientCreatedAt: clamped(input.clientCreatedAt, now),
      changeNo: sealed.changeNo,
      stateMac: stateMac(key.key, { messageId, currentRev: 0, deletedAt: null }),
      macKeyId: key.id,
    });
    await appendEntry(tx, conversation, entry, sealed, seq);
    await markRead(tx, viewer, conversationId, seq);
    await this.deps.outbox.emit(tx, chatMessagePostedV1, {
      aggregateId: messageId,
      aggregateVersion: 1,
      projectId: viewer.projectId,
      actor: { type: 'user', id: viewer.userId },
      payload: {
        conversationId,
        messageId,
        seq,
        senderUserId: viewer.userId,
        senderParticipantId: viewer.participantId,
        kind: conversation.kind as 'dm' | 'channel',
      },
    });
    return this.get(tx, messageId);
  }

  async edit(
    tx: TenantTransaction,
    viewer: ChatViewer,
    messageId: string,
    expectedRowVersion: number,
    body: string,
  ): Promise<ChatMessage> {
    return this.change(tx, viewer, messageId, expectedRowVersion, body);
  }

  async remove(
    tx: TenantTransaction,
    viewer: ChatViewer,
    messageId: string,
    expectedRowVersion: number,
  ): Promise<ChatMessage> {
    return this.change(tx, viewer, messageId, expectedRowVersion, null);
  }

  /** A message of a conversation the caller is in, as it reads now. */
  async get(tx: TenantTransaction, messageId: string): Promise<ChatMessage> {
    const message = await findMessage(tx, messageId);
    if (message === undefined) throw chatNotFound();
    return toMessage(message);
  }

  /** An edit (`body`) or a removal (`null`) of one's own message, within the window. */
  private async change(
    tx: TenantTransaction,
    viewer: ChatViewer,
    messageId: string,
    expectedRowVersion: number,
    body: string | null,
  ): Promise<ChatMessage> {
    const found = await findMessage(tx, messageId);
    if (found === undefined) throw chatNotFound();
    const conversation = await this.writable(tx, viewer, found.conversationId);
    // Read again under the conversation's lock: another change may have gone in.
    const message = await findMessage(tx, messageId);
    if (message === undefined) throw chatNotFound();
    if (message.senderUserId !== viewer.userId) throw chatForbidden();
    assertRowVersionMatches(expectedRowVersion, message.rowVersion);
    if (message.deletedAt !== null) throw messageRemoved();
    const now = this.deps.clock();
    if (now.getTime() - message.createdAt.getTime() > CHAT_EDIT_WINDOW_MINUTES * 60_000) {
      throw editWindowClosed();
    }
    // Every edit is kept for good, so it counts as a message sent. A removal happens once.
    if (body !== null) {
      await refuseAmountsTheReadersMayNotSee(tx, this.deps.moneyGuard, {
        conversationId: found.conversationId,
        fields: { body },
        editedSeq: message.seq,
      });
      await takeFromLimits(tx, viewer, sendLimits(viewer.userId, found.conversationId), now);
    }
    const key = await this.deps.keys.current(tx, viewer.tenantId);
    await this.writeChange(tx, conversation, key, message, body, now);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: viewer.userId,
      action: body === null ? 'chat.message_deleted' : 'chat.message_edited',
      recordType: 'chat_message',
      recordId: messageId,
      before: { bodyMac: message.bodyMac, currentRev: message.currentRev },
    });
    return this.get(tx, messageId);
  }

  private async writeChange(
    tx: TenantTransaction,
    conversation: ConversationRow,
    key: ChatMacKey,
    message: MessageView,
    body: string | null,
    now: Date,
  ): Promise<void> {
    const revNo = message.currentRev + 1;
    const entry = {
      messageId: message.id,
      revNo,
      senderUserId: message.senderUserId,
      body,
      at: now,
    };
    const sealed = sealEntry(conversation, key, entry);
    // The new text first: the database takes none for a message already removed.
    await appendEntry(tx, conversation, entry, sealed);
    const deletedAt = body === null ? now : null;
    await updateMessage(tx, message.id, {
      currentRev: revNo,
      editedAt: body === null ? message.editedAt : now,
      deletedAt,
      deletedBy: body === null ? message.senderUserId : null,
      changeNo: sealed.changeNo,
      stateMac: stateMac(key.key, { messageId: message.id, currentRev: revNo, deletedAt }),
      rowVersion: message.rowVersion + 1,
    });
  }

  /** The conversation, locked, if the caller may still write in it. */
  private async writable(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
  ): Promise<ConversationRow> {
    const conversation = await lockConversation(tx, conversationId);
    if (conversation === undefined) throw chatNotFound();
    const described = await this.deps.conversations.get(tx, viewer, conversationId);
    if (described.readOnly) throw conversationReadOnly();
    return conversation;
  }
}
