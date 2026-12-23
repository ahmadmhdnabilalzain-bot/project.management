import { createContext, useContext, type ReactNode } from 'react';

/**
 * The port the UI asks "may this user see X?". It only decides what to show: the server
 * enforces every permission (Standards §7). Until the API serves the caller's permissions
 * the default denies, so an entry that names a permission stays hidden rather than leaking.
 */
export type CanPermission = (permission: string) => boolean;

const denyAll: CanPermission = () => false;

const PermissionsContext = createContext<CanPermission>(denyAll);

/** The project the server has confirmed for this address, which the permissions belong to. */
const ConfirmedProjectContext = createContext<string | undefined>(undefined);

export function PermissionsProvider({
  can,
  projectId,
  children,
}: {
  readonly can: CanPermission;
  readonly projectId?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <ConfirmedProjectContext.Provider value={projectId}>
      <PermissionsContext.Provider value={can}>{children}</PermissionsContext.Provider>
    </ConfirmedProjectContext.Provider>
  );
}

export function useConfirmedProjectId(): string | undefined {
  return useContext(ConfirmedProjectContext);
}

export function useCan(): CanPermission {
  return useContext(PermissionsContext);
}
