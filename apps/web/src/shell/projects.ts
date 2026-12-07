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

const NO_PROJECTS: ProjectsResult = { projects: [], isLoading: false };

/**
 * The port the shell reads projects through. The projects module (spec 01) is not built
 * yet, so this returns an empty list; that module replaces this body and nothing else changes.
 */
export function useProjects(): ProjectsResult {
  return NO_PROJECTS;
}
