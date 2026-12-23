import type { ProjectDetail } from '@pm/contracts';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useProjectDetailQuery } from '../api/projects';
import { useSignedInUser } from '../features/auth/session-context';
import { PermissionsProvider } from '../shell/permissions';
import { useProjectId } from '../shell/use-project-id';

export interface CurrentProject {
  readonly project: ProjectDetail | undefined;
  readonly error: unknown;
  readonly retry: () => void;
}

const CurrentProjectContext = createContext<CurrentProject | undefined>(undefined);

/** The project the URL names. Only for screens under `/projects/$projectId`. */
export function useCurrentProject(): CurrentProject {
  const value = useContext(CurrentProjectContext);
  if (!value) throw new Error('useCurrentProject must be used inside <CurrentProjectProvider>.');
  return value;
}

/**
 * Sits above the whole frame, because the menu is outside the page. It loads the project the URL
 * names and hands the frame the permissions the server gave for it. Outside a project, and until
 * the answer arrives, nothing that needs a permission is shown.
 */
export function CurrentProjectProvider({ children }: { readonly children: ReactNode }) {
  const projectId = useProjectId();
  const user = useSignedInUser();
  const { data, error, refetch } = useProjectDetailQuery(user, projectId);

  const can = useMemo(() => {
    const granted = new Set(data?.permissions);
    return (permission: string) => granted.has(permission);
  }, [data]);

  const value = useMemo(
    () => ({ project: data, error, retry: () => void refetch() }),
    [data, error, refetch],
  );

  return (
    <CurrentProjectContext.Provider value={value}>
      <PermissionsProvider can={can} projectId={data?.projectId}>
        {children}
      </PermissionsProvider>
    </CurrentProjectContext.Provider>
  );
}
