import {
  getCloseoutItemRoute,
  getHandoverMeterRoute,
  getTocRoute,
  listCloseoutItemsRoute,
  listTocsRoute,
  type CloseoutItemDetail,
  type CloseoutItemList,
  type HandoverMeter,
  type TocDetail,
  type TocList,
} from '@pm/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

/** Under the project's key, so it is dropped with the project's own answers. */
export const handoverKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'handover'] as const;

export function useMeter(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...handoverKey(scope, projectId), 'meter'],
    queryFn: async ({ signal }): Promise<HandoverMeter> => {
      const { data, status } = await client.call(getHandoverMeterRoute, {
        signal,
        params: { projectId },
      });
      if (!('blocking' in data)) {
        throw unexpectedAnswer(getHandoverMeterRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useItemList(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...handoverKey(scope, projectId), 'items'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<CloseoutItemList> => {
      const { data, status } = await client.call(listCloseoutItemsRoute, {
        signal,
        params: { projectId },
        query: pageParam === '' ? {} : { cursor: pageParam },
      });
      if (!('page' in data)) {
        throw unexpectedAnswer(listCloseoutItemsRoute.operationId, status);
      }
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useItem(scope: ProjectScope, projectId: string, itemId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...handoverKey(scope, projectId), 'items', itemId],
    queryFn: async ({ signal }): Promise<CloseoutItemDetail> => {
      const { data, status } = await client.call(getCloseoutItemRoute, {
        signal,
        params: { projectId, itemId },
      });
      if (!('rounds' in data)) {
        throw unexpectedAnswer(getCloseoutItemRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCertificates(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...handoverKey(scope, projectId), 'certificates'],
    queryFn: async ({ signal }): Promise<TocList> => {
      const { data, status } = await client.call(listTocsRoute, {
        signal,
        params: { projectId },
      });
      if (!('data' in data)) throw unexpectedAnswer(listTocsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCertificate(scope: ProjectScope, projectId: string, tocId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...handoverKey(scope, projectId), 'certificates', tocId],
    queryFn: async ({ signal }): Promise<TocDetail> => {
      const { data, status } = await client.call(getTocRoute, {
        signal,
        params: { projectId, tocId },
      });
      if (!('outstanding' in data)) throw unexpectedAnswer(getTocRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
