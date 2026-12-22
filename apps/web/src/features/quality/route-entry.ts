import type { RouteEntry } from '../../app/route-entries';

/** Project-scoped route: `/projects/$projectId/quality`. The page loads on demand from `route.lazy.tsx`. */
export const routeEntry: RouteEntry = {
  id: 'quality',
  moduleId: 'quality',
  scope: 'project',
  path: 'quality',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
