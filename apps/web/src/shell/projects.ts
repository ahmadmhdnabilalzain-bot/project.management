import type { SessionProject } from '@pm/contracts';
import { useProjectDetailQuery, useProjectListQuery } from '../api/projects';
import { useSignedInUser } from '../features/auth/session-context';
import { useProjectId } from './use-project-id';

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
  /** True when a list is held, even if reading it again has failed since. */
  readonly hasList: boolean;
  readonly retry: () => void;
  /** True while the list is being read, a held one too. */
  readonly isReading: boolean;
}

function toProject({ projectId, name, code }: SessionProject): Project {
  return { id: projectId, name, ...(code ? { code } : {}) };
}

/** The projects of the signed-in person, as the shell reads them. */
export function useProjects(): ProjectsResult {
  const user = useSignedInUser();
  const query = useProjectListQuery(user);
  return {
    projects: (query.data ?? []).map(toProject),
    isLoading: query.isPending,
    hasList: query.data !== undefined,
    retry: () => void query.refetch(),
    isReading: query.isFetching,
    ...(query.error ? { error: query.error } : {}),
  };
}

/**
 * The project the address names, once the server has said so. It may belong to another of the
 * person's companies than the chosen one (a followed link), and the frame must then name that one.
 */
export function useShownProject() {
  const user = useSignedInUser();
  return useProjectDetailQuery(user, useProjectId()).data;
}
