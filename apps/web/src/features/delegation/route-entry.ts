import type { RouteEntry } from '../../app/route-entries';

export const routeEntry: RouteEntry = {
  id: 'delegation',
  moduleId: 'workflow',
  scope: 'project',
  path: 'delegation',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
