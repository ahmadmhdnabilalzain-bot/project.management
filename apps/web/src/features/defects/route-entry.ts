import type { RouteEntry } from '../../app/route-entries';

/** Snags, and one snag under them. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'snags',
    moduleId: 'quality',
    scope: 'project',
    path: 'snags',
    load: async () => (await import('./snags-route.lazy')).lazyRoute,
  },
  {
    id: 'snag',
    moduleId: 'quality',
    scope: 'project',
    path: 'snags/$snagId',
    load: async () => (await import('./snag-route.lazy')).lazyRoute,
  },
];
