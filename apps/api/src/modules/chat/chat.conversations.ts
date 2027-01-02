/** Who one can write to, the caller's conversations, and opening a direct message. */
import { CHAT_UNREAD_CAP, type ChatConversation, type ChatPerson } from '@pm/contracts';
import { canStartConversation } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { chatNotFound, chatTargetInvalid, partyNotReachable } from './chat.errors.js';
import { hiddenPeriods, isShown, unreadIn } from './chat.history.js';
import { newDirectMessageLimits, takeFromLimits } from './chat.limits.js';
import type { ChatViewer } from './chat.model.js';
import { callerParty, partyOf } from './chat.reach.js';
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

const mayWriteTo = (viewer: ChatViewer, person: ChatPerson): boolean =>
  canStartConversation(callerParty(viewer), [partyOf(person)]).allowed;

const toPerson = ({ participantId: _seat, ...person }: ProjectPerson): ChatPerson => person;

export class ChatConversations {
  constructor(private readonly deps: ConversationDeps) {}

  /** Never a person the rule forbids. */
  async recipients(tx: TenantTransaction, viewer: ChatViewer): Promise<ChatPerson[]> {
    return (await this.recipientsWithSeats(tx, viewer)).map(toPerson);
  }

  /** The same people with the seat each is on, for rules about companies. */
  async recipientsWithSeats(tx: TenantTransaction, viewer: ChatViewer): Promise<ProjectPerson[]> {
    const people = await peopleWhoChat(tx, viewer.projectId);
    return people.filter(
      (person) => person.userId !== viewer.userId && mayWriteTo(viewer, person),
    );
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
      items: shown.map((row) => describe(row, viewer)),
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
    return describe(row, viewer);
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
      const conversation = describe(existing, viewer);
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

function describe(row: MyConversation, viewer: ChatViewer): ChatConversation {
  const { conversation, lastReadSeq, counterpart, history } = row;
  const isDm = conversation.kind === 'dm';
  const lastSeq = conversation.nextSeq - 1;
  const unread = unreadIn(history, lastReadSeq, lastSeq);
  return {
    id: conversation.id,
    kind: isDm ? 'dm' : 'channel',
    title: conversation.title,
    counterpart: counterpart === null ? null : toCounterpart(counterpart),
    readOnly:
      viewer.principal.suspended === true ||
      conversation.state !== 'open' || !(isDm ? counterpart?.live === true : row.takesMyWriting),
    lastSeq,
    lastMessageAt: isShown(history, lastSeq)
      ? (conversation.lastMessageAt?.toISOString() ?? null)
      : null,
    lastReadSeq,
    unread: Math.min(unread, CHAT_UNREAD_CAP),
    unreadCapped: unread > CHAT_UNREAD_CAP,
    lastChangeNo: conversation.nextChangeNo - 1,
    hidden: hiddenPeriods(history),
  };
}

const toCounterpart = ({ live: _live, ...person }: Counterpart): ChatPerson => person;
