/**
 * Words typed and not yet sent, kept in the tab under the prefix that signing out clears, so that a
 * reload or a lost session loses nothing.
 */
import { useState } from 'react';
import { UNSENT_PREFIX } from '../../../api/unsent-work';
import { useSignedInUser } from '../../auth/session-context';

export function useTyped(at: string, initial: string) {
  const { identityId, organisationId } = useSignedInUser();
  const key = `${UNSENT_PREFIX}-note:${identityId}:${organisationId ?? ''}:${at}`;
  const [value, setValue] = useState(() => window.sessionStorage.getItem(key) ?? initial);
  return {
    value,
    write: (next: string) => {
      setValue(next);
      window.sessionStorage.setItem(key, next);
    },
    forget: () => {
      window.sessionStorage.removeItem(key);
    },
    /** Words are waiting here from before. */
    isKept: () => window.sessionStorage.getItem(key) !== null,
  };
}
