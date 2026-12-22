import type { SessionProject } from '@pm/contracts';
import { useProjectListQuery } from '../api/projects';
import { useSignedInUser } from '../features/auth/session-context';

export interface Project {
  readonly id: string;
  readonly name: string;
  /** Short project code shown beside the name, when the project has one. */
  readonly code?: string;
}

/** What the project switcher needs from the projects module. */
export interface ProjectsResult {
  readonly projects: readonly Project[];
  readonly isLoading: boolean;
  /** Set when the list could not be loaded; the switcher shows it with {@link ErrorState}. */
  readonly error?: unknown;
}

function toProject({ projectId, name, code }: SessionProject): Project {
  return { id: projectId, name, ...(code ? { code } : {}) };
}

/** The projects of the signed-in person, as the shell reads them. */
export function useProjects(): ProjectsResult {
  const user = useSignedInUser();
  const query = useProjectListQuery(user.organisationId);
  return {
    projects: (query.data ?? []).map(toProject),
    isLoading: query.isPending,
    ...(query.error ? { error: query.error } : {}),
  };
}
