import {
  getStageRoute,
  openStageRoute,
  type OpenStageRequest,
  type StageView,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's own key, so that a move refreshes what every page knows of the stage. */
const stageKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'stage', 'move'] as const;

/** The stage, and whether this person may move it now. */
export function useStage(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: stageKey(scope, projectId),
    queryFn: async ({ signal }) => {
      const answer: RouteResult<typeof getStageRoute> = await client.call(getStageRoute, {
        signal,
        params: { projectId },
      });
      const view: StageView = answer.data;
      return view;
    },
  });
}

export function useOpenStage(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (body: OpenStageRequest): Promise<void> => {
      await client.call(openStageRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['stage', projectId, body]),
      });
    },
    onSettled: () =>
      cache.invalidateQueries({ queryKey: projectQueryKeys.detail(scope, projectId) }),
  });
}
