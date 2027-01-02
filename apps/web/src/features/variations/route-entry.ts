import type { RouteEntry } from '../../app/route-entries';

/** The variation register, and one variation under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'variations',
    moduleId: 'variations',
    scope: 'project',
    path: 'variations',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'variation',
    moduleId: 'variations',
    scope: 'project',
    path: 'variations/$variationId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
