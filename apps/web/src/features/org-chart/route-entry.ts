import type { RouteEntry } from '../../app/route-entries';

export const routeEntry: RouteEntry = {
  id: 'org-chart',
  moduleId: 'org-chart',
  scope: 'project',
  path: 'organisation',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
