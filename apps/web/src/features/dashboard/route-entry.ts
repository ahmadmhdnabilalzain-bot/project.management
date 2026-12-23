import type { RouteEntry } from '../../app/route-entries';

/** App-level route: what waits for the person, across projects. The page itself loads on demand from `route.lazy.tsx`. */
export const routeEntry: RouteEntry = {
  id: 'dashboard',
  moduleId: 'workflow',
  scope: 'app',
  path: '/my-work',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
