import {
  askAssistantRoute,
  type AskAssistantRequest,
  type AssistantStatusResponse,
  type AssistantTurnResponse,
  getAssistantStatusRoute,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Whether the assistant can be asked on this project: the launcher's only question. */
export function useAssistantStatus(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'assistant', 'status'],
    queryFn: async ({ signal }): Promise<AssistantStatusResponse> => {
      const { data, status } = await client.call(getAssistantStatusRoute, {
        signal,
        params: { projectId },
      });
      if (!('available' in data))
        throw unexpectedAnswer(getAssistantStatusRoute.operationId, status);
      return data;
    },
  });
  return unlessRefused(query.data, query.error);
}

/** Asking. The same question of the same conversation sent again keeps its key. */
export function useAsk(projectId: string) {
  const client = useApiClient();
  const keyOf = useOperationKey();
  return useMutation({
    mutationFn: async (request: AskAssistantRequest): Promise<AssistantTurnResponse> => {
      const { data, status } = await client.call(askAssistantRoute, {
        params: { projectId },
        body: request,
        idempotencyKey: keyOf([projectId, request]),
      });
      if (!('turnId' in data)) throw unexpectedAnswer(askAssistantRoute.operationId, status);
      return data;
    },
  });
}
