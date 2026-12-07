import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { User } from 'oidc-client-ts';
import { AuthContext, type AuthContextProps } from 'react-oidc-context';
import { vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { AppServices } from '../app/providers';
import { createAppRouter } from '../app/router';
import { createI18n } from '../i18n';
import type { Language } from '../i18n/resources';

export interface FakeAuth {
  readonly value: AuthContextProps;
  readonly signinRedirect: ReturnType<typeof vi.fn>;
  readonly signoutRedirect: ReturnType<typeof vi.fn>;
}

interface FakeAuthOptions {
  readonly isAuthenticated?: boolean;
  readonly isLoading?: boolean;
  readonly error?: Error;
  readonly name?: string;
}

/**
 * A stand-in for the object `useAuth()` returns. The real provider talks to Keycloak;
 * tests exercise our code, not the library, so only the members we use are real.
 */
export function fakeAuth({
  isAuthenticated = true,
  isLoading = false,
  error,
  name = 'Dev User',
}: FakeAuthOptions = {}): FakeAuth {
  const signinRedirect = vi.fn().mockResolvedValue(undefined);
  const signoutRedirect = vi.fn().mockResolvedValue(undefined);
  const user = isAuthenticated
    ? new User({
        access_token: 'unused-test-token',
        token_type: 'Bearer',
        profile: {
          sub: 'user-1',
          iss: 'test',
          aud: 'pm-web',
          exp: 0,
          iat: 0,
          name,
          preferred_username: 'dev.user',
        },
      })
    : undefined;
  const value = {
    user,
    isAuthenticated,
    isLoading,
    error,
    activeNavigator: undefined,
    signinRedirect,
    signoutRedirect,
  } as unknown as AuthContextProps; // Test double: the library's full surface is not needed here.
  return { value, signinRedirect, signoutRedirect };
}

export interface RenderAppOptions {
  readonly path?: string;
  readonly language?: Language;
  readonly auth?: FakeAuth;
  readonly apiClient?: ApiClient;
}

const unusedApiClient: ApiClient = {
  call: () => Promise.reject(new Error('This test did not provide an API client.')),
};

/** Renders the real router, shell and providers with a fake sign-in and an injectable API client. */
export async function renderApp(options: RenderAppOptions = {}) {
  const { path = '/', language = 'en', auth = fakeAuth(), apiClient = unusedApiClient } = options;
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: [language],
    root: document.documentElement,
  });
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const view = render(
    <AuthContext.Provider value={auth.value}>
      <AppServices i18n={i18n} queryClient={queryClient} apiClient={apiClient}>
        <RouterProvider router={router} />
      </AppServices>
    </AuthContext.Provider>,
  );
  return { ...view, i18n, auth, router };
}
