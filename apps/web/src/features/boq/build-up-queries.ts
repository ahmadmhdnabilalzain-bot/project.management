import {
  getBoqBuildUpRoute,
  putBoqBuildUpRoute,
  applyBoqBuildUpRoute,
  type BoqBuildUp,
  type PutBoqBuildUp,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { boqKey, useRefresh } from './boq-queries';

/** Path parameters, which the client takes as a record of strings. */
interface Item extends Record<string, string> {
  readonly projectId: string;
  readonly billId: string;
  readonly itemId: string;
}

/** Costs: kept no longer than the visit. */
export function useBuildUp(scope: ProjectScope, item: Item) {
  const client = useApiClient();
  const { projectId, billId, itemId } = item;
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'build-up', itemId],
    gcTime: 0,
    queryFn: async ({ signal }): Promise<BoqBuildUp> => {
      const { data, status } = await client.call(getBoqBuildUpRoute, { signal, params: item });
      if (!('components' in data)) {
        throw unexpectedAnswer(getBoqBuildUpRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSaveBuildUp(scope: ProjectScope, item: Item) {
  const client = useApiClient();
  const refresh = useRefresh(scope, item.projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: PutBoqBuildUp; ifMatch: number | null }) => {
      await client.call(putBoqBuildUpRoute, {
        params: item,
        body,
        ...(ifMatch === null ? {} : { ifMatch }),
      });
    },
    onSettled: refresh,
  });
}

export function useApplyBuildUp(scope: ProjectScope, item: Item) {
  const client = useApiClient();
  const refresh = useRefresh(scope, item.projectId);
  return useMutation({
    mutationFn: async (ifMatch: number) => {
      await client.call(applyBoqBuildUpRoute, { params: item, ifMatch });
    },
    onSettled: refresh,
  });
}
