import {
  getProgressOverviewRoute,
  getProgressSeriesRoute,
  listProgressNodesRoute,
  type ProgressNodePage,
  type ProgressOverview,
  type ProgressSeries,
} from '@pm/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

const PAGE = '50';

const progressKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'progress'] as const;

export function useProgressOverview(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...progressKey(scope, projectId), 'overview'],
    queryFn: async ({ signal }): Promise<ProgressOverview> => {
      const answer: RouteResult<typeof getProgressOverviewRoute> = await client.call(
        getProgressOverviewRoute,
        { signal, params: { projectId } },
      );
      if (answer.status !== 200) {
        throw unexpectedAnswer(getProgressOverviewRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** `code` is a work package's; `null` is the whole project. */
export function useProgressSeries(scope: ProjectScope, projectId: string, code: string | null) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...progressKey(scope, projectId), 'series', code],
    queryFn: async ({ signal }): Promise<ProgressSeries> => {
      const answer: RouteResult<typeof getProgressSeriesRoute> = await client.call(
        getProgressSeriesRoute,
        { signal, params: { projectId }, query: code === null ? {} : { scope: code } },
      );
      if (answer.status !== 200) {
        throw unexpectedAnswer(getProgressSeriesRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The children of one node of the work tree; `null` is the project's work packages. */
export function useProgressNodes(scope: ProjectScope, projectId: string, parentId: string | null) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...progressKey(scope, projectId), 'nodes', parentId],
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }): Promise<ProgressNodePage> => {
      const answer: RouteResult<typeof listProgressNodesRoute> = await client.call(
        listProgressNodesRoute,
        {
          signal,
          params: { projectId },
          query: {
            limit: PAGE,
            ...(parentId === null ? {} : { parentId }),
            ...(pageParam === null ? {} : { cursor: pageParam }),
          },
        },
      );
      if (answer.status !== 200) {
        throw unexpectedAnswer(listProgressNodesRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.page.nextCursor,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
