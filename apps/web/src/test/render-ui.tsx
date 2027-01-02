import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createI18n } from '../i18n';
import type { Language } from '../i18n/resources';
import sentences from '../locales/en/errors.json';

/**
 * Renders one kit component with translations and a router (for components that link), without
 * the app shell or sign-in. The router has two routes, `/` and `/status`, for link targets.
 */
export async function renderUi(ui: ReactElement, options: { readonly language?: Language } = {}) {
  const { language = 'en' } = options;
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: [language],
    root: document.documentElement,
    // At once, so that no test depends on how fast a file is read.
    loadSentences: () => Promise.resolve(sentences),
  });
  const rootRoute = createRootRoute({ component: () => ui });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/' }),
    createRoute({ getParentRoute: () => rootRoute, path: '/status' }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await router.load();
  document.title = 'Kit test page'; // page-level axe rule; the app sets a real title per page
  const view = render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
  return { ...view, i18n };
}
