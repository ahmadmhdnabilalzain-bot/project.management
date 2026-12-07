import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { ApiClientProvider } from '../api/api-client-context';
import type { ApiClient } from '../api/client';
import { DeploymentProfileProvider } from '../config/deployment-profile';
import type { DeploymentProfile } from '../config/env';
import { DemoBanner } from '../shell/demo-banner';

export interface AppServicesProps {
  readonly i18n: I18n;
  readonly queryClient: QueryClient;
  readonly apiClient: ApiClient;
  /** Defaults to `local`: no demo banner. */
  readonly deploymentProfile?: DeploymentProfile;
  readonly children: ReactNode;
}

/** Language, server-state cache and API client. Everything is injected; nothing is a singleton. */
export function AppServices({
  i18n,
  queryClient,
  apiClient,
  deploymentProfile = 'local',
  children,
}: AppServicesProps) {
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <ApiClientProvider client={apiClient}>
          <DeploymentProfileProvider profile={deploymentProfile}>
            <DemoBanner />
            {children}
          </DeploymentProfileProvider>
        </ApiClientProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
