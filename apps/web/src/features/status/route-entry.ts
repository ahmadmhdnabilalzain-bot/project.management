import type { RouteEntry } from '../../app/route-entries';

/** App-level route: the system status page. The page itself loads on demand from `route.lazy.tsx`. */
export const routeEntry: RouteEntry = {
  id: 'status',
  moduleId: 'health',
  scope: 'app',
  path: '/status',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
