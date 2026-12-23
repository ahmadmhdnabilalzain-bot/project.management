import {
  countWorkItemsRoute,
  listWorkItemsRoute,
  type WorkItemCountsResponse,
  type WorkItemListResponse,
} from '@pm/contracts';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { pollEvery } from '../../api/polling';
import type { ProjectScope } from '../../api/query-keys';
import { usePersonsOwnRequest } from '../../api/use-own-request';
import type { Language } from '../../i18n/resources';
import { workKey } from '../notifications/queries';

/** Someone else can decide a step at any time, and no notice says that it left the list. */
const listInterval = pollEvery(60_000);
const countsInterval = pollEvery(60_000);

export function useWorkItems(scope: ProjectScope, language: Language) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = [...workKey(scope), 'list', language] as const;
  const person = usePersonsOwnRequest();
  const query = useInfiniteQuery({
    queryKey,
    enabled: scope.organisationId !== null,
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<WorkItemListResponse> => {
      const { data, status } = await client.call(listWorkItemsRoute, {
        signal,
        query: { language, cursor: pageParam },
        isBackground: person.isBackground(queries.getQueryState(queryKey)),
      });
      if (!('page' in data)) throw unexpectedAnswer(listWorkItemsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    refetchInterval: listInterval,
  });
  return {
    ...query,
    data: unlessRefused(query.data, query.error),
    fetchMore: () => person.ask(query.fetchNextPage),
    retry: () => person.ask(query.refetch),
  };
}

export function useWorkCounts(scope: ProjectScope) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = [...workKey(scope), 'counts'] as const;
  const person = usePersonsOwnRequest();
  const query = useQuery({
    queryKey,
    enabled: scope.organisationId !== null,
    queryFn: async ({ signal }): Promise<WorkItemCountsResponse> => {
      const { data, status } = await client.call(countWorkItemsRoute, {
        signal,
        isBackground: person.isBackground(queries.getQueryState(queryKey)),
      });
      if (!('open' in data)) throw unexpectedAnswer(countWorkItemsRoute.operationId, status);
      return data;
    },
    refetchInterval: countsInterval,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
