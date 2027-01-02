import type { RouteEntry } from '../../app/route-entries';

/** The company's own budget. The page loads on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'budget',
    moduleId: 'budget',
    scope: 'project',
    path: 'budget',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
];
