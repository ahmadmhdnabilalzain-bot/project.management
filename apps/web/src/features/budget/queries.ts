import {
  createCostCodeRoute,
  getBudgetRoute,
  putCommitmentsRoute,
  updateCostCodeRoute,
  type Budget,
  type CreateCostCode,
  type PutCommitments,
  type UpdateCostCode,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const budgetKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'budget'] as const;

/** Money of the reader's company: kept no longer than the visit. */
export function useBudget(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: budgetKey(scope, projectId),
    gcTime: 0,
    queryFn: async ({ signal }): Promise<Budget> => {
      const { data, status } = await client.call(getBudgetRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) throw unexpectedAnswer(getBudgetRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the budget is read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: budgetKey(scope, projectId) });
}

export function useCreateCostCode(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateCostCode) => {
      await client.call(createCostCodeRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['create', body]),
      });
    },
    onSettled: refresh,
  });
}

export function useUpdateCostCode(scope: ProjectScope, projectId: string, codeId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: UpdateCostCode; ifMatch: number }) => {
      await client.call(updateCostCodeRoute, { params: { projectId, codeId }, body, ifMatch });
    },
    onSettled: refresh,
  });
}

export function usePutCommitments(scope: ProjectScope, projectId: string, codeId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: PutCommitments; ifMatch: number }) => {
      await client.call(putCommitmentsRoute, { params: { projectId, codeId }, body, ifMatch });
    },
    onSettled: refresh,
  });
}
