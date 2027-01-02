/** Conversations, their members, and who one may write to. */
import {
  type ChatConversation,
  type ChatConversationListResponse,
  type ChatMember,
  type ChatPerson,
  createChatChannelRoute,
  type ChatMemberListResponse,
  getChatConversationRoute,
  listChatConversationsRoute,
  listChatMembersRoute,
  listChatRecipientsRoute,
  markChatReadRoute,
  openDirectMessageRoute,
  putChatChannelMemberRoute,
  removeChatChannelMemberRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { pollEvery } from '../../api/polling';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

const LIST_EVERY_MS = 15_000;

/** Under the project's key, so it is dropped with the project's own answers. */
export const chatKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'chat'] as const;

export function useConversations(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...chatKey(scope, projectId), 'conversations'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<ChatConversationListResponse> => {
      const { data, status } = await client.call(listChatConversationsRoute, {
        signal,
        params: { projectId },
        query: { cursor: pageParam },
      });
      if (!('nextCursor' in data)) {
        throw unexpectedAnswer(listChatConversationsRoute.operationId, status);
      }
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: pollEvery(LIST_EVERY_MS),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** One conversation by its address, for one that the list has not loaded. */
export function useConversation(
  scope: ProjectScope,
  projectId: string,
  conversationId: string | undefined,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...chatKey(scope, projectId), 'conversation', conversationId],
    enabled: conversationId !== undefined,
    queryFn: async ({ signal }): Promise<ChatConversation> => {
      const { data, status } = await client.call(getChatConversationRoute, {
        signal,
        params: { projectId, conversationId: conversationId ?? '' },
      });
      if (!('lastSeq' in data)) {
        throw unexpectedAnswer(getChatConversationRoute.operationId, status);
      }
      return data;
    },
    refetchInterval: pollEvery(LIST_EVERY_MS),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRecipients(scope: ProjectScope, projectId: string, isWanted: boolean) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...chatKey(scope, projectId), 'recipients'],
    enabled: isWanted,
    queryFn: async ({ signal }): Promise<readonly ChatPerson[]> => {
      const { data, status } = await client.call(listChatRecipientsRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(listChatRecipientsRoute.operationId, status);
      }
      return data.items;
    },
  });
}

export function useMembers(scope: ProjectScope, projectId: string, conversationId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...chatKey(scope, projectId), 'members', conversationId],
    queryFn: async ({ signal }): Promise<ChatMemberListResponse> => {
      const { data, status } = await client.call(listChatMembersRoute, {
        signal,
        params: { projectId, conversationId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listChatMembersRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the list and the members are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return async () => {
    await queries.invalidateQueries({ queryKey: [...chatKey(scope, projectId), 'conversations'] });
    await queries.invalidateQueries({ queryKey: [...chatKey(scope, projectId), 'conversation'] });
    await queries.invalidateQueries({ queryKey: [...chatKey(scope, projectId), 'members'] });
  };
}

export type NewConversation =
  | { readonly kind: 'dm'; readonly userId: string }
  | { readonly kind: 'channel'; readonly title: string; readonly memberIds: readonly string[] };

export function useStartConversation(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (start: NewConversation): Promise<ChatConversation> => {
      const { data, status } =
        start.kind === 'dm'
          ? await client.call(openDirectMessageRoute, {
              params: { projectId },
              body: { targetUserId: start.userId },
            })
          : await client.call(createChatChannelRoute, {
              params: { projectId },
              body: { title: start.title, memberIds: [...start.memberIds] },
            });
      if (!('lastSeq' in data)) {
        throw unexpectedAnswer(openDirectMessageRoute.operationId, status);
      }
      return data;
    },
    onSuccess: refresh,
  });
}

export type MemberChange =
  | { readonly userId: string; readonly role: ChatMember['role'] }
  | { readonly userId: string; readonly role: 'none' };

export function useChangeMember(scope: ProjectScope, projectId: string, conversationId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ userId, role }: MemberChange) => {
      const params = { projectId, conversationId, userId };
      if (role === 'none') await client.call(removeChatChannelMemberRoute, { params });
      else await client.call(putChatChannelMemberRoute, { params, body: { role } });
    },
    onSettled: refresh,
  });
}

export function useMarkRead(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const { mutate } = useMutation({
    mutationFn: async (read: { readonly conversationId: string; readonly lastReadSeq: number }) => {
      await client.call(markChatReadRoute, {
        params: { projectId, conversationId: read.conversationId },
        body: { lastReadSeq: read.lastReadSeq },
      });
    },
    onSuccess: refresh,
  });
  return mutate;
}
