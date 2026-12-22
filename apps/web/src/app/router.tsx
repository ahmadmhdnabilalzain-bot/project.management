import { createRootRoute, createRouter, Outlet, type RouterHistory } from '@tanstack/react-router';
import { AuthGate } from '../features/auth/auth-gate';
import { NotFoundPage } from '../routes/not-found-page';
import { AppShell } from '../shell/app-shell';
import { ModuleSwitchGate } from '../shell/module-switch-gate';
import { ModuleRouteGuard } from '../shell/module-switches';
import { NavRegistryProvider } from '../shell/nav-registry';
import { createAppNavRegistry } from './navigation';
import { buildFeatureRoutes, discoverRouteEntries } from './route-entries';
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
      <ModuleSwitchGate statusPage={<Outlet />}>
        <NavRegistryProvider registry={navRegistry}>
          <AppShell>
            <ModuleRouteGuard>
              <Outlet />
            </ModuleRouteGuard>
          </AppShell>
        </NavRegistryProvider>
      </ModuleSwitchGate>
    </AuthGate>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
});

// Feature routes come from `features/<name>/route-entry.ts` (see `route-entries.ts`): each page is
// its own lazy chunk, so the initial bundle holds only the frame. Adding a feature edits no file here.
const routeTree = buildFeatureRoutes(rootRoute, discoverRouteEntries());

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
