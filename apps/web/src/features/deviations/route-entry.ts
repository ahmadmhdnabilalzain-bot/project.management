import type { RouteEntry } from '../../app/route-entries';

/** The deviation register, and one deviation under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'deviations',
    moduleId: 'variations',
    scope: 'project',
    path: 'deviations',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'deviation',
    moduleId: 'variations',
    scope: 'project',
    path: 'deviations/$deviationId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
