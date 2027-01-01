import { type PrecheckReport, readPrecheckRoute, runPrecheckRoute } from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { unexpectedAnswer } from '../../api/answers';
import type { ProjectScope } from '../../api/query-keys';
import { submittalsKey } from './submittal-queries';

/** The findings of the checks on the revision shown, and the way to run them again on a draft. */
export function usePrecheck(
  scope: ProjectScope,
  projectId: string,
  submittalId: string,
  revisionNo: number,
) {
  const client = useApiClient();
  const queries = useQueryClient();
  const params = { projectId, submittalId };
  const queryKey = [...submittalsKey(scope, projectId), submittalId, 'precheck', revisionNo];
  const report = (data: unknown, operationId: string, status: number): PrecheckReport => {
    if (typeof data !== 'object' || data === null || !('ranAt' in data)) {
      throw unexpectedAnswer(operationId, status);
    }
    return data as PrecheckReport;
  };
  const stored = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(readPrecheckRoute, {
        signal,
        params,
        query: { revisionNo: String(revisionNo) },
      });
      return report(data, readPrecheckRoute.operationId, status);
    },
  });
  const run = useMutation({
    mutationFn: async () => {
      const { data, status } = await client.call(runPrecheckRoute, { params });
      return report(data, runPrecheckRoute.operationId, status);
    },
    onSuccess: (answer) => {
      queries.setQueryData(queryKey, answer);
    },
  });
  return { stored, run };
}
