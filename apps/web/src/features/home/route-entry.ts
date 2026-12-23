import type { RouteEntry } from '../../app/route-entries';

/** `/`, which belongs to no project: it leads into the person's project, or asks which. */
export const routeEntry: RouteEntry = {
  id: 'home',
  moduleId: 'workflow',
  scope: 'app',
  path: '/',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
