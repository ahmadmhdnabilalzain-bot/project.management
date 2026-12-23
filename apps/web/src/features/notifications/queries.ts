import {
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
  type NotificationListResponse,
  type UnreadCountResponse,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { pollEvery } from '../../api/polling';
import { usePersonsOwnRequest } from '../../api/use-own-request';
import type { ProjectScope } from '../../api/query-keys';
import type { Language } from '../../i18n/resources';

/** How often the count is asked until the signal stream of ADR-0015 D3 exists (its fallback). */
const countInterval = pollEvery(30_000);
/** A capped count no longer changes when something arrives, so the list is asked for by itself. */
const listInterval = pollEvery(60_000);

const updatesKey = ({ identityId, organisationId }: ProjectScope) =>
  ['updates', identityId, organisationId] as const;
export const updateListKey = (scope: ProjectScope) => [...updatesKey(scope), 'list'] as const;
/** My Work's own answers: something new arriving usually means it changed too. */
export const workKey = (scope: ProjectScope) => [...updatesKey(scope), 'work'] as const;

export const isForbidden = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403;

export function useUnreadCount(scope: ProjectScope) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...updatesKey(scope), 'count'],
    enabled: scope.organisationId !== null,
    queryFn: async ({ signal }): Promise<UnreadCountResponse> => {
      // Always a background call: a badge that keeps a session alive would never let it end.
      const { data, status } = await client.call(unreadCountRoute, { signal, isBackground: true });
      if (!('count' in data)) throw unexpectedAnswer(unreadCountRoute.operationId, status);
      return data;
    },
    refetchInterval: countInterval,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useUpdates(scope: ProjectScope, language: Language) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = [...updateListKey(scope), language] as const;
  const person = usePersonsOwnRequest();
  const query = useInfiniteQuery({
    queryKey,
    enabled: scope.organisationId !== null,
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<NotificationListResponse> => {
      const { data, status } = await client.call(listNotificationsRoute, {
        signal,
        query: { language, cursor: pageParam },
        isBackground: person.isBackground(queries.getQueryState(queryKey)),
      });
      if (!('page' in data)) throw unexpectedAnswer(listNotificationsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    refetchInterval: listInterval,
  });
  return {
    ...query,
    data: unlessRefused(query.data, query.error),
    fetchOlder: () => person.ask(query.fetchNextPage),
    retry: () => person.ask(query.refetch),
  };
}

/** Whatever the server answers, the count and the list are read again. */
function useRefresh(scope: ProjectScope) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: updatesKey(scope) });
}

export function useMarkRead(scope: ProjectScope) {
  const client = useApiClient();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (notificationId: string): Promise<void> => {
      await client.call(markReadRoute, { params: { notificationId } });
    },
    onSettled: refresh,
  });
}

export function useMarkAllRead(scope: ProjectScope) {
  const client = useApiClient();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (upToSeq: number): Promise<void> => {
      await client.call(markAllReadRoute, {
        body: { upToSeq, organisationId: scope.organisationId },
      });
    },
    onSettled: refresh,
  });
}
