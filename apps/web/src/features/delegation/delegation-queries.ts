import {
  createWorkflowDelegationRoute,
  listWorkflowDelegationsRoute,
  revokeWorkflowDelegationRoute,
  workflowDelegationsSchema,
  type WorkflowDelegationCreateBody,
  type WorkflowDelegations,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const delegationKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'delegation'] as const;

export function useDelegations(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: delegationKey(scope, projectId),
    queryFn: async ({ signal }): Promise<WorkflowDelegations> => {
      const { data, status } = await client.call(listWorkflowDelegationsRoute, {
        signal,
        params: { projectId },
      });
      const parsed = workflowDelegationsSchema.safeParse(data);
      if (!parsed.success) {
        throw unexpectedAnswer(listWorkflowDelegationsRoute.operationId, status);
      }
      return parsed.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useHandOver(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: WorkflowDelegationCreateBody): Promise<void> => {
      await client.call(createWorkflowDelegationRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['delegate', projectId, body]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: delegationKey(scope, projectId) }),
  });
}

export function useEndDelegation(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await client.call(revokeWorkflowDelegationRoute, { params: { projectId, id } });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: delegationKey(scope, projectId) }),
  });
}
