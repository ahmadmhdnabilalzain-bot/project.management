import {
  commitActivityRoute,
  type CommitActivity,
  type CommitmentResult,
  getWeeklyPlanRoute,
  recordCommitmentResultRoute,
  removeCommitmentRoute,
  type WeeklyPlan,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { programmeKey, useRefreshProgramme } from './queries';

/** `week` is any day of the wanted week; without one the server takes today's. */
export function useWeeklyPlan(scope: ProjectScope, projectId: string, week: string | undefined) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...programmeKey(scope, projectId), 'weekly-plan', week ?? 'now'],
    queryFn: async ({ signal }): Promise<WeeklyPlan> => {
      const { data, status } = await client.call(getWeeklyPlanRoute, {
        signal,
        params: { projectId },
        query: week === undefined ? {} : { week },
      });
      if (!('commitments' in data)) {
        throw unexpectedAnswer(getWeeklyPlanRoute.operationId, status);
      }
      return data;
    },
  });
}

/** `round` tells a new commitment from a retry: the same work may be removed and committed again. */
export function useCommitActivity(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ body, round }: { body: CommitActivity; round: number }) => {
      await client.call(commitActivityRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['commit', round, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useRecordResult(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ id, result }: { id: string; result: CommitmentResult }) => {
      await client.call(recordCommitmentResultRoute, {
        params: { projectId, commitmentId: id },
        body: result,
        idempotencyKey: keyFor(['result', id, result]),
      });
    },
    onSettled: refresh,
  });
}

export function useRemoveCommitment(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  return useMutation({
    mutationFn: async (id: string) => {
      await client.call(removeCommitmentRoute, { params: { projectId, commitmentId: id } });
    },
    onSettled: refresh,
  });
}
