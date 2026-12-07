import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { ApiClientProvider } from '../api/api-client-context';
import type { ApiClient } from '../api/client';

export interface AppServicesProps {
  readonly i18n: I18n;
  readonly queryClient: QueryClient;
  readonly apiClient: ApiClient;
  readonly children: ReactNode;
}

/** Language, server-state cache and API client. Everything is injected; nothing is a singleton. */
export function AppServices({ i18n, queryClient, apiClient, children }: AppServicesProps) {
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <ApiClientProvider client={apiClient}>{children}</ApiClientProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
