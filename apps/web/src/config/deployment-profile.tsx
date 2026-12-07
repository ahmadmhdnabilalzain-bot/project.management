import { createContext, useContext, type ReactNode } from 'react';
import type { DeploymentProfile } from './env';

const DeploymentProfileContext = createContext<DeploymentProfile>('local');

/** Makes the build's deployment profile available to the UI. Injected, like every other service. */
export function DeploymentProfileProvider({
  profile,
  children,
}: {
  readonly profile: DeploymentProfile;
  readonly children: ReactNode;
}) {
  return (
    <DeploymentProfileContext.Provider value={profile}>
      {children}
    </DeploymentProfileContext.Provider>
  );
}

export function useDeploymentProfile(): DeploymentProfile {
  return useContext(DeploymentProfileContext);
}
