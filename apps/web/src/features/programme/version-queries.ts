import {
  compareProgrammeVersionRoute,
  listProgrammeVersionsRoute,
  type ProgrammeComparison,
  type ProgrammeVersions,
  saveProgrammeVersionRoute,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { programmeKey, useRefreshProgramme } from './queries';

export function useProgrammeVersions(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...programmeKey(scope, projectId), 'versions'],
    queryFn: async ({ signal }): Promise<ProgrammeVersions['versions']> => {
      const { data, status } = await client.call(listProgrammeVersionsRoute, {
        signal,
        params: { projectId },
      });
      if (!('versions' in data)) {
        throw unexpectedAnswer(listProgrammeVersionsRoute.operationId, status);
      }
      return data.versions;
    },
  });
}

export function useProgrammeComparison(scope: ProjectScope, projectId: string, versionId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...programmeKey(scope, projectId), 'comparison', versionId],
    queryFn: async ({ signal }): Promise<ProgrammeComparison> => {
      const { data, status } = await client.call(compareProgrammeVersionRoute, {
        signal,
        params: { projectId, versionId },
      });
      if (!('activities' in data)) {
        throw unexpectedAnswer(compareProgrammeVersionRoute.operationId, status);
      }
      return data;
    },
  });
}

export function useSaveProgrammeVersion(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (name: string) => {
      await client.call(saveProgrammeVersionRoute, {
        params: { projectId },
        body: { name },
        idempotencyKey: keyFor(['version', name]),
      });
    },
    onSettled: refresh,
  });
}
