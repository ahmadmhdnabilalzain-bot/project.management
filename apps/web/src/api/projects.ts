import { getProjectRoute, listProjectsRoute, type ProjectDetail } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './api-client-context';
import { API_CLIENT_ERROR, ApiError } from './errors';
import { isTransient } from './query-client';
import { projectQueryKeys, type ProjectScope } from './query-keys';

/** The server answered with a status the contract allows but that carries no data. */
function unexpected(operation: string, status: number): ApiError {
  return new ApiError({
    code: API_CLIENT_ERROR.unexpectedStatus,
    message: 'The call did not return the expected answer.',
    operation,
    status,
  });
}

/** The projects the signed-in person has a seat on, for the company shown. */
export function useProjectListQuery(scope: ProjectScope) {
  const client = useApiClient();
  return useQuery({
    queryKey: projectQueryKeys.list(scope),
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(listProjectsRoute, { signal });
      if (!('projects' in data)) throw unexpected(listProjectsRoute.operationId, status);
      return data.projects;
    },
  });
}

/**
 * One project, with what the person may do in it. Disabled until the URL names a project.
 *
 * The last answer is kept only through a failure that can pass by itself. A refusal (the seat is
 * gone, say) takes it away, so no screen and no permission outlives it.
 */
export function useProjectDetailQuery(scope: ProjectScope, projectId: string | undefined) {
  const client = useApiClient();
  const { data, error, refetch } = useQuery({
    queryKey: projectQueryKeys.detail(scope, projectId ?? ''),
    enabled: projectId !== undefined,
    queryFn: async ({ signal }): Promise<ProjectDetail> => {
      const { data, status } = await client.call(getProjectRoute, {
        signal,
        params: { projectId: projectId ?? '' },
      });
      if (!('permissions' in data)) throw unexpected(getProjectRoute.operationId, status);
      return data;
    },
  });
  return { data: error && !isTransient(error) ? undefined : data, error, refetch };
}
