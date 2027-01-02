import { useRef } from 'react';
import {
  askAssistantRoute,
  type AskAssistantRequest,
  type AssistantStatusResponse,
  type AssistantTurnResponse,
  getAssistantStatusRoute,
  PROBLEM_CODES,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError } from '../../api/errors';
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

/**
 * Asking. A request that failed keeps its key when it is sent again, so it is answered once. One
 * that was answered, or whose answer is gone, takes a new key: asking again asks again.
 */
export function useAsk(projectId: string) {
  const client = useApiClient();
  const keyOf = useOperationKey();
  const settled = useRef(0);
  return useMutation({
    mutationFn: async (request: AskAssistantRequest): Promise<AssistantTurnResponse> => {
      const { data, status } = await client.call(askAssistantRoute, {
        params: { projectId },
        body: request,
        idempotencyKey: keyOf([projectId, request, settled.current]),
      });
      if (!('turnId' in data)) throw unexpectedAnswer(askAssistantRoute.operationId, status);
      return data;
    },
    onSuccess: () => {
      settled.current += 1;
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === PROBLEM_CODES.assistantAnswerNotKept) {
        settled.current += 1;
      }
    },
  });
}
