import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  useRouterState,
  type RouterHistory,
} from '@tanstack/react-router';
import { LoginFailedPage } from '../features/auth/login-failed-page';
import { SessionGate } from '../features/auth/session-gate';
import { SignedOutPage } from '../features/auth/signed-out-page';
import { PortalNotice } from '../features/portals/portal-notice';
import { NotFoundPage } from '../routes/not-found-page';
import { AppShell } from '../shell/app-shell';
import { ModuleSwitchGate } from '../shell/module-switch-gate';
import { ModuleRouteGuard } from '../shell/module-switches';
import { NavRegistryProvider } from '../shell/nav-registry';
import { CurrentProjectProvider } from './current-project';
import { createAppNavRegistry } from './navigation';
import { buildFeatureRoutes, discoverRouteEntries } from './route-entries';
import { RouteError, RouteErrorPage } from './route-error-page';
import { RoutePending } from './route-pending';

/** Show the pending skeleton only for loads slower than this, so fast navigations do not flash. */
const PENDING_DELAY_MS = 200;
/** Once shown, keep the skeleton at least this long, so it does not flicker away. */
const PENDING_MIN_MS = 300;

const navRegistry = createAppNavRegistry();

// Opened once, by a person who was invited: it stays out of everybody's first download.
const InvitationPage = lazyRouteComponent(
  () => import('../features/auth/invitation-page'),
  'InvitationPage',
);

// The first page of a person without a session; a signed-in person never downloads it.
const SignInPage = lazyRouteComponent(
  () => import('../features/portals/sign-in-page'),
  'SignInPage',
);

/** Pages a person without a session may see. Everything else is behind the gate. */
const PUBLIC_PAGES = [
  { path: '/sign-in', component: SignInPage },
  { path: '/signed-out', component: SignedOutPage },
  { path: '/login-failed', component: LoginFailedPage },
  { path: '/invitation', component: InvitationPage },
] as const;

function RootLayout() {
  // The page that is drawn, not the address: on the way to another page the address is ahead, and
  // a project page would be drawn once without the providers it needs.
  const pathname = useRouterState({
    select: (state) => state.matches.at(-1)?.pathname ?? state.location.pathname,
  });
  // `/invitation/` is the same page: treated as private, it would end up in `return_to`.
  const page = pathname.replace(/(?<=.)\/+$/, '');
  if (PUBLIC_PAGES.some((candidate) => candidate.path === page)) return <Outlet />;
  return (
    <SessionGate statusPage={<Outlet />}>
      <ModuleSwitchGate statusPage={<Outlet />}>
        <NavRegistryProvider registry={navRegistry}>
          <CurrentProjectProvider>
            <AppShell>
              <PortalNotice />
              <ModuleRouteGuard>
                <Outlet />
              </ModuleRouteGuard>
            </AppShell>
          </CurrentProjectProvider>
        </NavRegistryProvider>
      </ModuleSwitchGate>
    </SessionGate>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
});

// Feature routes come from `features/<name>/route-entry.ts` (see `route-entries.ts`): each page is
// its own lazy chunk, so the initial bundle holds only the frame. Adding a feature edits no file here.
const publicRoutes = PUBLIC_PAGES.map((page) =>
  createRoute({ getParentRoute: () => rootRoute, path: page.path, component: page.component }),
);
const routeTree = buildFeatureRoutes(rootRoute, discoverRouteEntries(), publicRoutes);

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
