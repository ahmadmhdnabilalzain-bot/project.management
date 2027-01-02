import {
  getProjectReferencesRoute,
  type ProjectReferences,
  type SetProjectReferences,
  setProjectReferencesRoute,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { setupKey } from './queries';

const referencesKey = (scope: ProjectScope, projectId: string) =>
  [...setupKey(scope), 'projects', projectId, 'references'] as const;

export function useProjectReferences(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: referencesKey(scope, projectId),
    queryFn: async ({ signal }): Promise<ProjectReferences> => {
      const { data, status } = await client.call(getProjectReferencesRoute, {
        params: { projectId },
        signal,
      });
      if (!('rowVersion' in data)) {
        throw unexpectedAnswer(getProjectReferencesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSaveReferences(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      body,
      rowVersion,
    }: {
      readonly body: SetProjectReferences;
      /** The version of the record the person was looking at. */
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(setProjectReferencesRoute, {
        params: { projectId },
        body,
        ifMatch: rowVersion,
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: referencesKey(scope, projectId) }),
  });
}
