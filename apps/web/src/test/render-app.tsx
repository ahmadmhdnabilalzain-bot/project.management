import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { AuthContext } from 'react-oidc-context';
import type { ApiClient } from '../api/client';
import type { DeploymentProfile } from '../config/env';
import { AppServices } from '../app/providers';
import { createAppRouter } from '../app/router';
import { createI18n } from '../i18n';
import { disabledModulesQueryKey } from '../shell/module-switch-gate';
import { PermissionsProvider, type CanPermission } from '../shell/permissions';
import { fakeAuth, type FakeAuth } from '../features/auth/fake-auth';
import type { Language } from '../i18n/resources';

export { fakeAuth };

export interface RenderAppOptions {
  readonly path?: string;
  readonly language?: Language;
  readonly auth?: FakeAuth;
  readonly apiClient?: ApiClient;
  readonly deploymentProfile?: DeploymentProfile;
  /** Modules the installation has switched off. `null`: let the app ask `apiClient`. */
  readonly disabledModules?: readonly string[] | null;
  /** What the user may see. Without it, the shell's default applies: nothing that needs a permission. */
  readonly can?: CanPermission;
}

const unusedApiClient: ApiClient = {
  call: () => Promise.reject(new Error('This test did not provide an API client.')),
};

/** Renders the real router, shell and providers with a fake sign-in and an injectable API client. */
export async function renderApp(options: RenderAppOptions = {}) {
  const {
    path = '/',
    language = 'en',
    auth = fakeAuth(),
    apiClient = unusedApiClient,
    deploymentProfile,
    disabledModules = [],
    can,
  } = options;
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: [language],
    root: document.documentElement,
  });
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  // Resolve the matched route and its lazy chunk first, so tests never race the pending skeleton.
  await router.load();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (disabledModules !== null) {
    queryClient.setQueryData(disabledModulesQueryKey, { disabled: disabledModules });
  }

  const view = render(
    <AuthContext.Provider value={auth.value}>
      <AppServices
        i18n={i18n}
        queryClient={queryClient}
        apiClient={apiClient}
        {...(deploymentProfile === undefined ? {} : { deploymentProfile })}
      >
        {can === undefined ? (
          <RouterProvider router={router} />
        ) : (
          <PermissionsProvider can={can}>
            <RouterProvider router={router} />
          </PermissionsProvider>
        )}
      </AppServices>
    </AuthContext.Provider>,
  );
  return { ...view, i18n, auth, router };
}
