import type { RouteEntry } from '../../app/route-entries';

/** The register of transmittals, one of them under it, and the company's distribution lists. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'transmittals',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/transmittals',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'transmittal',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/transmittals/$transmittalId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
  {
    id: 'distribution-lists',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/distribution-lists',
    load: async () => (await import('./lists-route.lazy')).lazyRoute,
  },
];
