import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import type { UserManager } from 'oidc-client-ts';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { AuthProvider } from 'react-oidc-context';
import { ApiClientProvider } from '../api/api-client-context';
import type { ApiClient } from '../api/client';
import { returnToFromState } from '../features/auth/return-to';
import type { AppRouter } from './router';

/**
 * Sign-in layer: owns the OIDC session. Kept separate from {@link AppServices} so tests
 * can swap it for a fake `AuthContext` without touching the rest of the wiring.
 */
export function AuthBoundary({
  userManager,
  router,
  children,
}: {
  readonly userManager: UserManager;
  readonly router: AppRouter;
  readonly children: ReactNode;
}) {
  return (
    <AuthProvider
      userManager={userManager}
      onSigninCallback={(user) => {
        // Drop `?code&state` from the URL and go back to where the user was heading.
        router.history.replace(returnToFromState(user?.state));
      }}
    >
      {children}
    </AuthProvider>
  );
}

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
