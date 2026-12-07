import { createContext, useContext, type ReactNode } from 'react';

/**
 * The port the UI asks "may this user see X?". It only decides what to show: the server
 * enforces every permission (Standards §7). Until the API serves the caller's permissions
 * the default denies, so an entry that names a permission stays hidden rather than leaking.
 */
export type CanPermission = (permission: string) => boolean;

const denyAll: CanPermission = () => false;

const PermissionsContext = createContext<CanPermission>(denyAll);

export function PermissionsProvider({
  can,
  children,
}: {
  readonly can: CanPermission;
  readonly children: ReactNode;
}) {
  return <PermissionsContext.Provider value={can}>{children}</PermissionsContext.Provider>;
}

export function useCan(): CanPermission {
  return useContext(PermissionsContext);
}
