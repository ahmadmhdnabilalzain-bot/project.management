/**
 * The two threads of a record. The first read of a thread takes its latest page; after that only
 * what was written since is asked for.
 */
import {
  type ChatRecordType,
  type ChatThread,
  type ChatThreadMessage,
  type ChatThreadMessageListResponse,
  type ChatThreadScope,
  listChatThreadMessagesRoute,
  listChatThreadsRoute,
  markChatThreadReadRoute,
  postChatThreadMessageRoute,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { pollEvery } from '../../api/polling';
import type { ProjectScope } from '../../api/query-keys';
import { chatKey } from './queries';
import { mergeMessages, syncedTo } from './thread-model';
import type { Outgoing } from './thread-queries';

const SUMMARY_EVERY_MS = 15_000;
const MESSAGES_EVERY_MS = 4_000;

export interface RecordRef {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly recordType: ChatRecordType;
  readonly recordId: string;
}

const recordKey = ({ scope, projectId, recordType, recordId }: RecordRef) =>
  [...chatKey(scope, projectId), 'record', recordType, recordId] as const;

export function useThreadSummaries(record: RecordRef) {
  const client = useApiClient();
  const { projectId, recordType, recordId } = record;
  const query = useQuery({
    queryKey: [...recordKey(record), 'summaries'],
    queryFn: async ({ signal }): Promise<readonly ChatThread[]> => {
      const { data, status } = await client.call(listChatThreadsRoute, {
        signal,
        params: { projectId, recordType, recordId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listChatThreadsRoute.operationId, status);
      return data.items;
    },
    refetchInterval: pollEvery(SUMMARY_EVERY_MS),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export interface HeldMessages {
  readonly messages: readonly ChatThreadMessage[];
  /** Older messages remain on the server. */
  readonly hasOlder: boolean;
}

export function useRecordThread(record: RecordRef, threadScope: ChatThreadScope) {
  const client = useApiClient();
  const queries = useQueryClient();
  const { projectId, recordType, recordId } = record;
  const keyFor = [...recordKey(record), threadScope] as const;
  const params = { projectId, recordType, recordId, scope: threadScope };
  const read = useCallback(
    async (
      query: Readonly<Record<string, string>>,
      signal?: AbortSignal,
    ): Promise<ChatThreadMessageListResponse> => {
      const { data, status } = await client.call(listChatThreadMessagesRoute, {
        ...(signal === undefined ? {} : { signal }),
        params: { projectId, recordType, recordId, scope: threadScope },
        query,
      });
      if (!('more' in data)) {
        throw unexpectedAnswer(listChatThreadMessagesRoute.operationId, status);
      }
      return data;
    },
    [client, projectId, recordType, recordId, threadScope],
  );

  /** What is held now, with these messages merged in: read at the end, so nothing is overwritten. */
  const withMessages = (
    incoming: readonly ChatThreadMessage[],
    hasOlder?: boolean,
  ): HeldMessages => {
    const held = queries.getQueryData<HeldMessages>(keyFor);
    return {
      messages: mergeMessages(held?.messages ?? [], incoming),
      hasOlder: hasOlder ?? held?.hasOlder ?? false,
    };
  };

  const query = useQuery({
    queryKey: keyFor,
    queryFn: async ({ signal }): Promise<HeldMessages> => {
      const held = queries.getQueryData<HeldMessages>(keyFor);
      if (held === undefined || held.messages.length === 0) {
        const latest = await read({}, signal);
        return withMessages(latest.items, latest.more);
      }
      let since = syncedTo(held.messages);
      const changed: ChatThreadMessage[] = [];
      for (;;) {
        const page = await read({ changedAfter: String(since) }, signal);
        changed.push(...page.items);
        if (!page.more || page.items.length === 0) break;
        since = syncedTo(page.items);
      }
      return withMessages(changed);
    },
    refetchInterval: pollEvery(MESSAGES_EVERY_MS),
  });

  const older = useMutation({
    mutationFn: async () => {
      const first = queries.getQueryData<HeldMessages>(keyFor)?.messages[0];
      const page = await read(first === undefined ? {} : { before: String(first.seq) });
      queries.setQueryData<HeldMessages>(keyFor, withMessages(page.items, page.more));
    },
  });

  const refreshSummaries = () =>
    queries.invalidateQueries({ queryKey: [...recordKey(record), 'summaries'] });

  const post = useMutation({
    mutationFn: async ({ body, clientMsgId }: Outgoing) => {
      const { data, status } = await client.call(postChatThreadMessageRoute, {
        params,
        body: { body, clientMsgId },
        idempotencyKey: clientMsgId,
      });
      if (!('seq' in data)) {
        throw unexpectedAnswer(postChatThreadMessageRoute.operationId, status);
      }
      queries.setQueryData<HeldMessages>(keyFor, withMessages([data]));
    },
    onSettled: refreshSummaries,
  });

  const { mutate: markRead } = useMutation({
    mutationFn: async (lastReadSeq: number) => {
      await client.call(markChatThreadReadRoute, { params, body: { lastReadSeq } });
    },
    onSuccess: refreshSummaries,
  });

  return {
    query: { ...query, data: unlessRefused(query.data, query.error) },
    older,
    post,
    markRead,
  };
}
