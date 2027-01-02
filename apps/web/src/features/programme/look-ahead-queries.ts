import { getLookAheadRoute, type LOOK_AHEAD_WEEKS, type LookAhead } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { programmeKey } from './queries';

export type Weeks = (typeof LOOK_AHEAD_WEEKS)[number];

export function useLookAhead(scope: ProjectScope, projectId: string, weeks: Weeks) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...programmeKey(scope, projectId), 'look-ahead', weeks],
    queryFn: async ({ signal }): Promise<LookAhead> => {
      const { data, status } = await client.call(getLookAheadRoute, {
        signal,
        params: { projectId },
        query: { weeks },
      });
      if (!('activities' in data)) {
        throw unexpectedAnswer(getLookAheadRoute.operationId, status);
      }
      return data;
    },
  });
}
