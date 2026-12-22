import { getProjectRoute, listProjectsRoute, type ProjectDetail } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './api-client-context';
import { API_CLIENT_ERROR, ApiError } from './errors';
import { projectQueryKeys } from './query-keys';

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
export function useProjectListQuery(organisationId: string | null) {
  const client = useApiClient();
  return useQuery({
    queryKey: projectQueryKeys.list(organisationId),
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(listProjectsRoute, { signal });
      if (!('projects' in data)) throw unexpected(listProjectsRoute.operationId, status);
      return data.projects;
    },
  });
}

/** One project, with what the person may do in it. Disabled until the URL names a project. */
export function useProjectDetailQuery(
  organisationId: string | null,
  projectId: string | undefined,
) {
  const client = useApiClient();
  return useQuery({
    queryKey: projectQueryKeys.detail(organisationId, projectId ?? ''),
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
}
