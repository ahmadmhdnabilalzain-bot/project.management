import {
  createPermitRoute,
  getPermitRoute,
  listPermitsRoute,
  permitChoicesRoute,
  type CreatePermit,
  type PermitChoices,
  type PermitDetail,
  type PermitList,
  type PtwStatus,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from './use-operation-key';

export const permitsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'permits'] as const;

export function usePermitList(
  scope: ProjectScope,
  projectId: string,
  status: PtwStatus | undefined,
) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...permitsKey(scope, projectId), 'list', status ?? 'all'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<PermitList> => {
      const answer = await client.call(listPermitsRoute, {
        signal,
        params: { projectId },
        query: { status, cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(listPermitsRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function usePermitChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...permitsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<PermitChoices> => {
      const answer = await client.call(permitChoicesRoute, { signal, params: { projectId } });
      if (!('canCreate' in answer.data)) {
        throw unexpectedAnswer(permitChoicesRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
}

export function usePermit(scope: ProjectScope, projectId: string, permitId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...permitsKey(scope, projectId), 'one', permitId],
    queryFn: async ({ signal }): Promise<PermitDetail> => {
      const answer = await client.call(getPermitRoute, {
        signal,
        params: { projectId, permitId },
      });
      if (!('history' in answer.data)) {
        throw unexpectedAnswer(getPermitRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCreatePermit(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreatePermit): Promise<string> => {
      const answer = await client.call(createPermitRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(body),
      });
      if (!('id' in answer.data)) {
        throw unexpectedAnswer(createPermitRoute.operationId, answer.status);
      }
      return answer.data.id;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: permitsKey(scope, projectId) }),
  });
}
