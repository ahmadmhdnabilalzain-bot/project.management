import type { RouteEntry } from '../../app/route-entries';

/** The register of requests for information, and one request under it. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'rfis',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/rfis',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'rfi',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/rfis/$rfiId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
