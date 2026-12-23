import type { RouteEntry } from '../../app/route-entries';

export const routeEntry: RouteEntry = {
  id: 'blockers',
  moduleId: 'blockers',
  scope: 'project',
  path: 'blockers',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
