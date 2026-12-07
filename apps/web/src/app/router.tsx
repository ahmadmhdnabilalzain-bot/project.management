import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  type RouterHistory,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { AuthGate } from '../features/auth/auth-gate';
import { DashboardPage } from '../features/dashboard/dashboard-page';
import { StatusPage } from '../features/status/status-page';
import { AppShell } from '../shell/app-shell';
import { useDocumentTitle } from '../shell/use-document-title';
import { RouteErrorPage } from './route-error-page';

function RootLayout() {
  return (
    <AuthGate>
      <AppShell>
        <Outlet />
      </AppShell>
    </AuthGate>
  );
}

function NotFoundPage() {
  const { t } = useTranslation('common');
  useDocumentTitle(t('notFound.title'));
  return (
    <section aria-labelledby="not-found-title" className="flex flex-col items-start gap-4">
      <h1 id="not-found-title" className="text-2xl font-semibold">
        {t('notFound.title')}
      </h1>
      <p>{t('notFound.body')}</p>
      <Link to="/" className="rounded-md bg-brand-700 px-4 py-2 text-white">
        {t('notFound.action')}
      </Link>
    </section>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
});

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: DashboardPage,
});
const statusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/status',
  component: StatusPage,
});

const routeTree = rootRoute.addChildren([dashboardRoute, statusRoute]);

export function createAppRouter(options: { readonly history?: RouterHistory } = {}) {
  return createRouter({
    routeTree,
    defaultPreload: 'intent',
    defaultErrorComponent: RouteErrorPage,
    ...(options.history ? { history: options.history } : {}),
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
