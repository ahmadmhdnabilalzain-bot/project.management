/**
 * The messages of one conversation. The first read takes the latest page; after that only what was
 * written, edited or removed since is asked for, and merged in by id.
 */
import {
  type ChatMessage,
  type ChatMessageListResponse,
  deleteChatMessageRoute,
  editChatMessageRoute,
  listChatMessagesRoute,
  postChatMessageRoute,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { pollEvery } from '../../api/polling';
import type { ProjectScope } from '../../api/query-keys';
import { chatKey } from './queries';
import { mergeMessages, syncedTo } from './thread-model';

const THREAD_EVERY_MS = 4_000;

export interface Thread {
  readonly messages: readonly ChatMessage[];
  /** Older messages remain on the server. */
  readonly hasOlder: boolean;
}

export interface Outgoing {
  readonly body: string;
  /** Made once for a message: sending it again is the same message. */
  readonly clientMsgId: string;
}

export function useThread(scope: ProjectScope, projectId: string, conversationId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = [...chatKey(scope, projectId), 'thread', conversationId] as const;
  const read = useCallback(
    async (
      query: Readonly<Record<string, string>>,
      signal?: AbortSignal,
    ): Promise<ChatMessageListResponse> => {
      const { data, status } = await client.call(listChatMessagesRoute, {
        ...(signal === undefined ? {} : { signal }),
        params: { projectId, conversationId },
        query,
      });
      if (!('more' in data)) throw unexpectedAnswer(listChatMessagesRoute.operationId, status);
      return data;
    },
    [client, projectId, conversationId],
  );

  /** What is held now, with these messages merged in: read at the end, so nothing is overwritten. */
  const withMessages = (incoming: readonly ChatMessage[], hasOlder?: boolean): Thread => {
    const held = queries.getQueryData<Thread>(keyFor);
    return {
      messages: mergeMessages(held?.messages ?? [], incoming),
      hasOlder: hasOlder ?? held?.hasOlder ?? false,
    };
  };

  const query = useQuery({
    queryKey: keyFor,
    queryFn: async ({ signal }): Promise<Thread> => {
      const held = queries.getQueryData<Thread>(keyFor);
      if (held === undefined || held.messages.length === 0) {
        const latest = await read({}, signal);
        return withMessages(latest.items, latest.more);
      }
      let since = syncedTo(held.messages);
      const changed: ChatMessage[] = [];
      for (;;) {
        const page = await read({ changedAfter: String(since) }, signal);
        changed.push(...page.items);
        if (!page.more || page.items.length === 0) break;
        since = syncedTo(page.items);
      }
      return withMessages(changed);
    },
    refetchInterval: pollEvery(THREAD_EVERY_MS),
  });

  const older = useMutation({
    mutationFn: async () => {
      const first = queries.getQueryData<Thread>(keyFor)?.messages[0];
      const page = await read(first === undefined ? {} : { before: String(first.seq) });
      queries.setQueryData<Thread>(keyFor, withMessages(page.items, page.more));
    },
  });

  /** Puts a message the server has just answered with into the thread. */
  const keep = (message: ChatMessage) => {
    queries.setQueryData<Thread>(keyFor, withMessages([message]));
  };
  const refreshList = () =>
    queries.invalidateQueries({ queryKey: [...chatKey(scope, projectId), 'conversations'] });

  const post = useMutation({
    mutationFn: async ({ body, clientMsgId }: Outgoing) => {
      const { data, status } = await client.call(postChatMessageRoute, {
        params: { projectId, conversationId },
        body: { body, clientMsgId },
        idempotencyKey: clientMsgId,
      });
      if (!('seq' in data)) throw unexpectedAnswer(postChatMessageRoute.operationId, status);
      keep(data);
    },
    onSettled: refreshList,
  });

  /** A new text, or `null` to remove the message. */
  const change = useMutation({
    mutationFn: async ({
      message,
      body,
    }: {
      readonly message: ChatMessage;
      readonly body: string | null;
    }) => {
      const options = {
        params: { projectId, messageId: message.id },
        ifMatch: message.rowVersion,
      };
      const { data, status } =
        body === null
          ? await client.call(deleteChatMessageRoute, options)
          : await client.call(editChatMessageRoute, { ...options, body: { body } });
      if (!('seq' in data)) throw unexpectedAnswer(editChatMessageRoute.operationId, status);
      keep(data);
    },
    onSettled: refreshList,
  });

  return { query: { ...query, data: unlessRefused(query.data, query.error) }, older, post, change };
}
