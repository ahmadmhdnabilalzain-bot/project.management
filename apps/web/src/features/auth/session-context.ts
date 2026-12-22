import { createContext, useContext } from 'react';
import type { SignedInUser } from './session';

export const SessionUserContext = createContext<SignedInUser | undefined>(undefined);

/** The signed-in person. Only for screens rendered inside the session gate. */
export function useSignedInUser(): SignedInUser {
  const user = useContext(SessionUserContext);
  if (!user) throw new Error('useSignedInUser must be used inside <SessionGate>.');
  return user;
}

/** The company the screens show: the only one, or the one chosen. */
export function companyName(user: SignedInUser): string | undefined {
  return user.organisations.find((own) => own.organisationId === user.organisationId)?.name;
}
