import type { RouteEntry } from '../../app/route-entries';

/** Site stock of a project. The page loads on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'site-stock',
    moduleId: 'deliveries',
    scope: 'project',
    path: 'site-stock',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
];
