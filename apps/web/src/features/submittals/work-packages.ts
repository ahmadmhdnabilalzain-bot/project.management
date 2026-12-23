import { listProgressNodesRoute, type ProgressNodePage } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

export type WorkPackage = ProgressNodePage['data'][number];

/** The work packages directly under one of them (none named: the top ones), of one project. */
export function useWorkPackages(scope: ProjectScope, projectId: string, parentId?: string) {
  const client = useApiClient();
  return useQuery({
    // The project is in the key: another project's packages are never offered.
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'work-packages', parentId ?? ''],
    queryFn: async ({ signal }): Promise<WorkPackage[]> => {
      const all: WorkPackage[] = [];
      let cursor: string | undefined;
      do {
        const { data, status } = await client.call(listProgressNodesRoute, {
          signal,
          params: { projectId },
          query: { parentId, cursor, limit: '200' },
        });
        if (status !== 200) {
          throw unexpectedAnswer(listProgressNodesRoute.operationId, status);
        }
        const page: ProgressNodePage = data;
        all.push(...page.data);
        cursor = page.page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return all;
    },
  });
}
