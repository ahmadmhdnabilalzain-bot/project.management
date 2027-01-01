import type { RouteEntry } from '../../app/route-entries';

/** The defect registers, and one record under each. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'ncrs',
    moduleId: 'quality',
    scope: 'project',
    path: 'ncrs',
    load: async () => (await import('./ncrs-route.lazy')).lazyRoute,
  },
  {
    id: 'ncr',
    moduleId: 'quality',
    scope: 'project',
    path: 'ncrs/$ncrId',
    load: async () => (await import('./ncr-route.lazy')).lazyRoute,
  },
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
