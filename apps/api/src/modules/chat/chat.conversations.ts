/** Who one can write to, the caller's conversations, and opening a direct message. */
import { CHAT_UNREAD_CAP, type ChatConversation, type ChatPerson } from '@pm/contracts';
import { canStartConversation, type ChatParty } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { chatNotFound, chatTargetInvalid, partyNotReachable } from './chat.errors.js';
import { newDirectMessageLimits, takeFromLimits } from './chat.limits.js';
import type { ChatViewer } from './chat.model.js';
import { peopleWhoChat, type ProjectPerson } from './chat.people.js';
import {
  type Counterpart,
  findMine,
  findMyDirectMessage,
  insertDirectMessage,
  listMine,
  markRead,
  type MyConversation,
} from './chat.repository.js';

export interface ConversationDeps {
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'warn'>;
  readonly clock: () => Date;
}

const callerParty = ({ principal }: ChatViewer): ChatParty => ({
  partyTypeId: principal.partyTypeId ?? '',
  participantStatus: principal.suspended === true ? 'suspended' : 'active',
  accessMode: 'user',
});

const partyOf = (person: ChatPerson): ChatParty => ({
  partyTypeId: person.partyType,
  participantStatus: 'active',
  accessMode: 'user',
});

const mayWriteTo = (viewer: ChatViewer, person: ChatPerson): boolean =>
  canStartConversation(callerParty(viewer), [partyOf(person)]).allowed;

const toPerson = ({ participantId: _seat, ...person }: ProjectPerson): ChatPerson => person;

export class ChatConversations {
  constructor(private readonly deps: ConversationDeps) {}

  /** Never a person the rule forbids. */
  async recipients(tx: TenantTransaction, viewer: ChatViewer): Promise<ChatPerson[]> {
    const people = await peopleWhoChat(tx, viewer.projectId);
    return people
      .filter((person) => person.userId !== viewer.userId && mayWriteTo(viewer, person))
      .map(toPerson);
  }

  async list(
    tx: TenantTransaction,
    viewer: ChatViewer,
    page: { readonly limit: number; readonly after?: InstantPosition | undefined },
  ): Promise<ConversationPage> {
    const rows = await listMine(tx, viewer, page);
    const shown = rows.slice(0, page.limit);
    const last = shown.at(-1);
    return {
      items: shown.map(describe),
      next:
        rows.length > page.limit && last !== undefined
          ? { at: last.position, id: last.conversation.id }
          : null,
    };
  }

  async get(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
  ): Promise<ChatConversation> {
    const row = await findMine(tx, viewer, conversationId);
    if (row === undefined) throw chatNotFound();
    return describe(row);
  }

  async openDirectMessage(
    tx: TenantTransaction,
    viewer: ChatViewer,
    targetUserId: string,
  ): Promise<{ created: boolean; conversation: ChatConversation }> {
    const target = (await peopleWhoChat(tx, viewer.projectId)).find(
      (person) => person.userId === targetUserId,
    );
    if (target === undefined || target.userId === viewer.userId) throw chatTargetInvalid();
    const existing = await findMyDirectMessage(tx, viewer, target);
    if (existing !== undefined) {
      const conversation = describe(existing);
      if (conversation.readOnly) throw chatTargetInvalid();
      return { created: false, conversation };
    }
    if (!mayWriteTo(viewer, target)) {
      this.deps.logger.warn(
        { projectId: viewer.projectId, userId: viewer.userId, reason: 'client_side' },
        'Conversation refused by the reach rule',
      );
      throw partyNotReachable();
    }
    await takeFromLimits(tx, viewer, newDirectMessageLimits(viewer.userId), this.deps.clock());
    const id = await insertDirectMessage(tx, viewer, target);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: viewer.userId,
      action: 'chat.conversation_created',
      recordType: 'chat_conversation',
      recordId: id,
      after: { kind: 'dm', otherUserId: target.userId },
    });
    return { created: true, conversation: await this.get(tx, viewer, id) };
  }

  /** Records how far the caller has read, never past what has been written. */
  async read(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    lastReadSeq: number,
  ): Promise<ChatConversation> {
    const row = await findMine(tx, viewer, conversationId);
    if (row === undefined) throw chatNotFound();
    await markRead(tx, viewer, conversationId, Math.min(lastReadSeq, row.conversation.nextSeq - 1));
    return this.get(tx, viewer, conversationId);
  }
}

export interface ConversationPage {
  readonly items: ChatConversation[];
  readonly next: InstantPosition | null;
}

function describe({ conversation, lastReadSeq, counterpart }: MyConversation): ChatConversation {
  const isDm = conversation.kind === 'dm';
  const lastSeq = conversation.nextSeq - 1;
  const unread = lastSeq - lastReadSeq;
  return {
    id: conversation.id,
    kind: isDm ? 'dm' : 'channel',
    title: conversation.title,
    counterpart: counterpart === null ? null : toCounterpart(counterpart),
    readOnly: conversation.state !== 'open' || (isDm && counterpart?.live !== true),
    lastSeq,
    lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null,
    lastReadSeq,
    unread: Math.min(unread, CHAT_UNREAD_CAP),
    unreadCapped: unread > CHAT_UNREAD_CAP,
    lastChangeNo: conversation.nextChangeNo - 1,
  };
}

const toCounterpart = ({ live: _live, ...person }: Counterpart): ChatPerson => person;
