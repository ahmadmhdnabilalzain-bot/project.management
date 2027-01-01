import { useCallback, useContext } from 'react';
import { SessionUserContext } from '../features/auth/session-context';

/**
 * What the person's roles in the chosen company permit, outside any project. It only decides what
 * to show: the server authorises every request again.
 */
export function useCompanyCan(): (permission: string) => boolean {
  // Without a session nothing is permitted.
  const companyPermissions = useContext(SessionUserContext)?.companyPermissions;
  return useCallback(
    (permission: string) => companyPermissions?.includes(permission) === true,
    [companyPermissions],
  );
}
