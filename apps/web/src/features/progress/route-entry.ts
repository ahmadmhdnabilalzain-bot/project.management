import type { RouteEntry } from '../../app/route-entries';

export const routeEntry: RouteEntry = {
  id: 'progress',
  moduleId: 'progress',
  scope: 'project',
  path: 'progress',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
