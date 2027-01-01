import type { RouteEntry } from '../../app/route-entries';

/** The inspection requests, and one request under them. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'quality',
    moduleId: 'quality',
    scope: 'project',
    path: 'quality',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'inspection',
    moduleId: 'quality',
    scope: 'project',
    path: 'quality/inspections/$inspectionId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
