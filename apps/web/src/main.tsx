import './styles/index.css';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApiClient } from './api/client';
import { createQueryClient } from './api/query-client';
import { AppServices } from './app/providers';
import { createAppRouter } from './app/router';
import { ConfigError, loadRuntimeConfig, type AppConfig } from './config/env';
import { AuthPlatformProvider, type AuthPlatform } from './features/auth/platform';
import { reloadWhenRestored } from './features/auth/restored-page';
import { createSessionLossHandler } from './features/auth/session';
import { createStepUpRequests } from './features/auth/step-up-requests';
import { createI18n } from './i18n';
import { browserPreferenceStorage } from './i18n/browser-storage';
import { describeError, logger } from './observability/logger';

function requireRootElement(): HTMLElement {
  const element = document.getElementById('root');
  if (!element) throw new Error('index.html has no #root element.');
  return element;
}

/** Misconfiguration is an operator problem: show the exact keys, in plain text, before anything else loads. */
function renderStartupFailure(root: HTMLElement, error: unknown): void {
  const details = error instanceof ConfigError ? error.message : 'The application failed to start.';
  const heading = document.createElement('h1');
  heading.textContent = 'Application cannot start';
  const body = document.createElement('pre');
  body.textContent = details;
  root.replaceChildren(heading, body);
}

async function start(): Promise<void> {
  const root = requireRootElement();
  let config: AppConfig;
  try {
    config = loadRuntimeConfig();
  } catch (error) {
    logger.error('Web configuration is invalid.', describeError(error));
    renderStartupFailure(root, error);
    return;
  }

  const i18n = await createI18n({
    storage: browserPreferenceStorage(),
    browserLanguages: navigator.languages,
    root: document.documentElement,
  });
  const queryClient = createQueryClient();
  const stepUp = createStepUpRequests();
  const apiClient = createApiClient({
    baseUrl: config.apiBasePath,
    onUnauthorized: createSessionLossHandler(queryClient),
    onStepUpRequired: stepUp.request,
  });
  const platform: AuthPlatform = {
    apiBasePath: config.apiBasePath,
    hasSignInCards: config.hasSignInCards,
    assign: (url) => {
      window.location.assign(url);
    },
    storage: window.sessionStorage,
    stepUp,
  };
  const router = createAppRouter();
  reloadWhenRestored(window, () => {
    window.location.reload();
  });

  createRoot(root).render(
    <StrictMode>
      <AuthPlatformProvider platform={platform}>
        <AppServices
          i18n={i18n}
          queryClient={queryClient}
          apiClient={apiClient}
          deploymentProfile={config.deploymentProfile}
        >
          <RouterProvider router={router} />
        </AppServices>
      </AuthPlatformProvider>
    </StrictMode>,
  );
}

start().catch((error: unknown) => {
  logger.error('Application failed to start.', describeError(error));
  renderStartupFailure(requireRootElement(), error);
});
