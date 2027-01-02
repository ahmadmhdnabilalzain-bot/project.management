/** A stand-in for the chat routes, at the client's edge. Synthetic people and messages only. */
import {
  type ChatConversation,
  type ChatMember,
  type ChatMessage,
  type ChatPerson,
  createChatChannelRoute,
  deleteChatMessageRoute,
  editChatMessageRoute,
  getChatConversationRoute,
  listChatConversationsRoute,
  listChatMembersRoute,
  listChatMessagesRoute,
  listChatRecipientsRoute,
  markChatReadRoute,
  openDirectMessageRoute,
  postChatMessageRoute,
  putChatChannelMemberRoute,
  removeChatChannelMemberRoute,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal, testUser } from './fake-api';

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
export const ME = testUser().userId ?? '';

export function person(name: string, tail: string, changes: Partial<ChatPerson> = {}): ChatPerson {
  return {
    userId: id(tail),
    name,
    organisationName: 'Harbour Consult',
    organisationNameAr: null,
    partyType: 'lead_consultant',
    ...changes,
  };
}
export const AMAL = person('Amal Haddad', '00d01');
export const BADR = person('Badr Nasser', '00d02');

export function conversation(changes: Partial<ChatConversation> = {}): ChatConversation {
  return {
    id: id('0c001'),
    kind: 'channel',
    title: 'Level 3 slab',
    counterpart: null,
    readOnly: false,
    lastSeq: 0,
    lastMessageAt: null,
    lastReadSeq: 0,
    unread: 0,
    unreadCapped: false,
    lastChangeNo: 0,
    hidden: [],
    ...changes,
  };
}
export const directWith = (other: ChatPerson, tail = '0c002') =>
  conversation({ id: id(tail), kind: 'dm', title: null, counterpart: other });

export function message(seq: number, changes: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: id(`0e0${String(seq).padStart(2, '0')}`),
    conversationId: id('0c001'),
    seq,
    changeNo: seq,
    senderUserId: AMAL.userId,
    senderName: AMAL.name,
    clientMsgId: id(`0f0${String(seq).padStart(2, '0')}`),
    clientCreatedAt: null,
    deletedAt: null,
    body: `Message ${String(seq)}`,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    editedAt: null,
    rowVersion: 1,
    ...changes,
  };
}

export const member = (of: ChatPerson, changes: Partial<ChatMember> = {}): ChatMember => ({
  ...of,
  role: 'member',
  active: true,
  mayRemove: false,
  ...changes,
});

export interface FakeChat {
  listed?: readonly ChatConversation[];
  /** Readable by id but not on the first page of the list. */
  elsewhere?: readonly ChatConversation[];
  messages?: Readonly<Record<string, readonly ChatMessage[]>>;
  members?: readonly ChatMember[];
  addable?: readonly ChatPerson[];
  ownCompanyOnly?: boolean;
  /** Answers a send; the default takes it. */
  send?: (body: string) => Promise<unknown>;
}

const ok = <T>(data: T) => Promise.resolve({ status: 200, data });

export function fakeChat(server: FakeChat = {}) {
  const listed = [...(server.listed ?? [conversation()])];
  const all = () => [...listed, ...(server.elsewhere ?? [])];
  let sent = 100;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const params = (options.params ?? {}) as Record<string, string>;
    switch (route.operationId) {
      case listChatConversationsRoute.operationId:
        return ok({ items: listed, nextCursor: null });
      case getChatConversationRoute.operationId: {
        const found = all().find((one) => one.id === params['conversationId']);
        return found ? ok(found) : Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
      }
      case listChatMessagesRoute.operationId: {
        const query = (options.query ?? {}) as Record<string, string>;
        const items = server.messages?.[params['conversationId'] ?? ''] ?? [];
        return ok({ items: query['changedAfter'] === undefined ? items : [], more: false });
      }
      case postChatMessageRoute.operationId: {
        const { body } = options.body as { body: string };
        if (server.send) return server.send(body);
        sent += 1;
        return ok(message(sent, { body, senderUserId: ME }));
      }
      case editChatMessageRoute.operationId:
      case deleteChatMessageRoute.operationId:
        return ok(message(1, { senderUserId: ME }));
      case listChatMembersRoute.operationId:
      case putChatChannelMemberRoute.operationId:
        return ok({
          items: server.members ?? [],
          addable: server.addable ?? [],
          ownCompanyOnly: server.ownCompanyOnly ?? false,
        });
      case removeChatChannelMemberRoute.operationId:
        return ok(undefined);
      case markChatReadRoute.operationId:
        return ok(conversation());
      case listChatRecipientsRoute.operationId:
        return ok({ items: [AMAL, BADR] });
      case openDirectMessageRoute.operationId:
      case createChatChannelRoute.operationId:
        return ok(conversation());
      default:
        return Promise.reject(new Error(`Unexpected call ${route.operationId}`));
    }
  });
  const client: ApiClient = {
    call: call as unknown as ApiClient['call'],
    file: () => Promise.reject(new Error('Chat has no files here.')),
  };
  /** The calls of one route, with what was sent. */
  const callsOf = (route: RouteContract) =>
    call.mock.calls.filter(([called]) => called.operationId === route.operationId);
  return { client, callsOf };
}
