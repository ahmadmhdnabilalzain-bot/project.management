import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
} from '@tanstack/react-router';
import { AuthGate } from '../features/auth/auth-gate';
import { NotFoundPage } from '../routes/not-found-page';
import { AppShell } from '../shell/app-shell';
import { NavRegistryProvider } from '../shell/nav-registry';
import { createAppNavRegistry } from './navigation';
import { RouteError, RouteErrorPage } from './route-error-page';
import { RoutePending } from './route-pending';

/** Show the pending skeleton only for loads slower than this, so fast navigations do not flash. */
const PENDING_DELAY_MS = 200;
/** Once shown, keep the skeleton at least this long, so it does not flicker away. */
const PENDING_MIN_MS = 300;

const navRegistry = createAppNavRegistry();

function RootLayout() {
  return (
    <AuthGate>
      <NavRegistryProvider registry={navRegistry}>
        <AppShell>
          <Outlet />
        </AppShell>
      </NavRegistryProvider>
    </AuthGate>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
});

// Page code is loaded on demand (`.lazy`): each page is its own chunk, so the initial bundle
// holds only the frame. A feature route follows the same pattern: a route here, a `*.lazy.tsx` in `routes/`.
const dashboardRoute = createRoute({ getParentRoute: () => rootRoute, path: '/' }).lazy(
  async () => {
    const module = await import('../routes/home.lazy');
    return module.homeLazyRoute;
  },
);
const statusRoute = createRoute({ getParentRoute: () => rootRoute, path: '/status' }).lazy(
  async () => {
    const module = await import('../routes/status.lazy');
    return module.statusLazyRoute;
  },
);

const routeTree = rootRoute.addChildren([dashboardRoute, statusRoute]);

export function createAppRouter(options: { readonly history?: RouterHistory } = {}) {
  return createRouter({
    routeTree,
    defaultPreload: 'intent',
    // Every route gets an error boundary (inside the frame) and a pending skeleton.
    defaultErrorComponent: RouteError,
    defaultPendingComponent: RoutePending,
    defaultPendingMs: PENDING_DELAY_MS,
    defaultPendingMinMs: PENDING_MIN_MS,
    ...(options.history ? { history: options.history } : {}),
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
