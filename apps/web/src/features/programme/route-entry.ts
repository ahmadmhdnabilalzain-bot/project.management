import type { RouteEntry } from '../../app/route-entries';

/** Project-scoped route: `/projects/$projectId/programme`. The page loads on demand. */
export const routeEntry: RouteEntry = {
  id: 'programme',
  moduleId: 'programme',
  scope: 'project',
  path: 'programme',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
