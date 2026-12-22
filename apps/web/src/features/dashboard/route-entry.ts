import type { RouteEntry } from '../../app/route-entries';

/** App-level route: the home page. The page itself loads on demand from `route.lazy.tsx`. */
export const routeEntry: RouteEntry = {
  id: 'dashboard',
  moduleId: 'workflow',
  scope: 'app',
  path: '/',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
