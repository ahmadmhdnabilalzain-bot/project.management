import {
  changeProgrammeRoute,
  type ChangeProgramme,
  createProgrammeRoute,
  getProgrammeRoute,
  listProgrammeImportsRoute,
  listProgrammeNodesRoute,
  PROBLEM_CODES,
  type Programme,
  type ProgrammeImportList,
  type ProgrammeNodes,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

export const programmeKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'programme'] as const;

/**
 * `null`: nobody has started a programme on this project yet. `'anothers'`: another main
 * contractor has, and this company does not read it.
 */
export function useProgramme(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...programmeKey(scope, projectId), 'whole'],
    queryFn: async ({ signal }): Promise<Programme | 'anothers' | null> => {
      try {
        const { data, status } = await client.call(getProgrammeRoute, {
          signal,
          params: { projectId },
        });
        if (!('activities' in data)) {
          throw unexpectedAnswer(getProgrammeRoute.operationId, status);
        }
        return data;
      } catch (error) {
        if (error instanceof ApiError && error.code === PROBLEM_CODES.notFound) return null;
        if (
          error instanceof ApiError &&
          error.code === PROBLEM_CODES.programmeOfAnotherContractor
        ) {
          return 'anothers';
        }
        throw error;
      }
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useProgrammeNodes(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...programmeKey(scope, projectId), 'nodes'],
    queryFn: async ({ signal }): Promise<ProgrammeNodes['nodes']> => {
      const { data, status } = await client.call(listProgrammeNodesRoute, {
        signal,
        params: { projectId },
      });
      if (!('nodes' in data)) throw unexpectedAnswer(listProgrammeNodesRoute.operationId, status);
      return data.nodes;
    },
  });
}

export function useProgrammeImports(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...programmeKey(scope, projectId), 'imports'],
    queryFn: async ({ signal }): Promise<ProgrammeImportList['imports']> => {
      const { data, status } = await client.call(listProgrammeImportsRoute, {
        signal,
        params: { projectId },
      });
      if (!('imports' in data)) {
        throw unexpectedAnswer(listProgrammeImportsRoute.operationId, status);
      }
      return data.imports;
    },
  });
}

/** Whatever a change answers, everything of the programme is read again. */
export function useRefreshProgramme(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: programmeKey(scope, projectId) });
}

export function useStartProgramme(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (projectStart: string) => {
      await client.call(createProgrammeRoute, {
        params: { projectId },
        body: { projectStart },
        idempotencyKey: keyFor(['start', projectStart]),
      });
    },
    onSettled: refresh,
  });
}

export function useChangeProgramme(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshProgramme(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      version,
      change,
    }: {
      /** The version the change was written against: a newer programme refuses it. */
      readonly version: number;
      readonly change: ChangeProgramme;
    }) => {
      await client.call(changeProgrammeRoute, {
        params: { projectId },
        body: change,
        ifMatch: version,
        idempotencyKey: keyFor([version, change]),
      });
    },
    onSettled: refresh,
  });
}
