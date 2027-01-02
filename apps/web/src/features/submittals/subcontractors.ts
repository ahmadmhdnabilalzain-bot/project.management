import { listSubmittalSubcontractorsRoute, type SubmittalSubcontractor } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

/** The subcontractors this company appointed on the project. */
export function useSubcontractors(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'submittal-subcontractors'],
    queryFn: async ({ signal }): Promise<SubmittalSubcontractor[]> => {
      const { data, status } = await client.call(listSubmittalSubcontractorsRoute, {
        signal,
        params: { projectId },
      });
      if (status !== 200) {
        throw unexpectedAnswer(listSubmittalSubcontractorsRoute.operationId, status);
      }
      return data.data;
    },
  });
}
