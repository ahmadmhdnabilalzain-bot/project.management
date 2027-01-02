import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { createQueryClient } from '../api/query-client';
import type { DeploymentProfile } from '../config/env';
import { AppServices } from '../app/providers';
import { createAppRouter } from '../app/router';
import { AuthPlatformProvider } from '../features/auth/platform';
import { createSessionLossHandler } from '../features/auth/session';
import { createStepUpRequests } from '../features/auth/step-up-requests';
import { createI18n } from '../i18n';
import type { Language } from '../i18n/resources';
import sentences from '../locales/en/errors.json';
import { disabledModulesQueryKey, sessionQueryKey } from '../api/query-keys';
import { createFakeApi, testUser, type FakeServer } from './fake-api';

export interface RenderAppOptions extends FakeServer {
  readonly path?: string;
  readonly language?: Language;
  /** Answers the routes that are not about sign-in or projects. */
  readonly apiClient?: ApiClient;
  readonly deploymentProfile?: DeploymentProfile;
  readonly hasSignInCards?: boolean;
  /** Modules the installation has switched off. `null`: let the app ask `apiClient`. */
  readonly disabledModules?: readonly string[] | null;
}

const unusedApiClient: ApiClient = {
  call: () => Promise.reject(new Error('This test did not provide an API client.')),
  file: () => Promise.reject(new Error('This test did not provide an API client.')),
};

/** Renders the real router, shell and providers over a fake server and a browser that never leaves. */
export async function renderApp(options: RenderAppOptions = {}) {
  const {
    path = '/',
    language = 'en',
    apiClient = unusedApiClient,
    deploymentProfile,
    hasSignInCards = false,
    disabledModules = [],
    ...server
  } = options;
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: [language],
    root: document.documentElement,
    // At once, so that no test depends on how fast a file is read.
    loadSentences: () => Promise.resolve(sentences),
  });
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  // Resolve the matched route and its lazy chunk first, so tests never race the pending skeleton.
  await router.load();
  const queryClient = createQueryClient({ defaultOptions: { queries: { retry: false } } });
  if (disabledModules !== null) {
    queryClient.setQueryData(disabledModulesQueryKey, { disabled: disabledModules });
  }
  // A test that says nothing about the user starts signed in, without waiting for the answer.
  if (server.user === undefined) {
    queryClient.setQueryData(sessionQueryKey, { signedIn: true, user: testUser() });
  }
  const api = createFakeApi(server, apiClient);
  const assign = vi.fn<(url: string) => void>();

  const stepUp = createStepUpRequests();

  const view = render(
    <AuthPlatformProvider
      platform={{ apiBasePath: '/api', assign, storage: sessionStorage, stepUp, hasSignInCards }}
    >
      <AppServices
        i18n={i18n}
        queryClient={queryClient}
        apiClient={api.client}
        {...(deploymentProfile === undefined ? {} : { deploymentProfile })}
      >
        <RouterProvider router={router} />
      </AppServices>
    </AuthPlatformProvider>,
  );
  const onUnauthorized = createSessionLossHandler(queryClient);
  return { ...view, i18n, router, api, assign, queryClient, onUnauthorized, stepUp };
}
