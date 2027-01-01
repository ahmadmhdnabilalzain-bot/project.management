import { getStageRoute, type StageView } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './api-client-context';
import { projectQueryKeys, type ProjectScope } from './query-keys';
import type { RouteResult } from './client';

/** The stage the project is at, for a person who may see it. */
export function useProjectStage(scope: ProjectScope, projectId: string, enabled: boolean) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'stage'],
    enabled,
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
