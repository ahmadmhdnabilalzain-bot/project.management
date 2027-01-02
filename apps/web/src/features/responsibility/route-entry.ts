import type { RouteEntry } from '../../app/route-entries';

export const routeEntry: RouteEntry = {
  id: 'responsibility',
  moduleId: 'responsibility',
  scope: 'project',
  path: 'responsibility',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
