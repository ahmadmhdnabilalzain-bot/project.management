import type { RouteEntry } from '../../app/route-entries';

export const routeEntry: RouteEntry = {
  id: 'emergency',
  moduleId: 'emergency',
  scope: 'project',
  path: 'emergency',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
