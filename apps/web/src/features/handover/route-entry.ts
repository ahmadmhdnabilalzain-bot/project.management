import type { RouteEntry } from '../../app/route-entries';

/** The meter, the package and its items, and the certificates. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'handover',
    moduleId: 'handover',
    scope: 'project',
    path: 'handover',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'handover-items',
    moduleId: 'handover',
    scope: 'project',
    path: 'handover/items',
    load: async () => (await import('./items-route.lazy')).lazyRoute,
  },
  {
    id: 'handover-item',
    moduleId: 'handover',
    scope: 'project',
    path: 'handover/items/$itemId',
    load: async () => (await import('./item-route.lazy')).lazyRoute,
  },
  {
    id: 'handover-certificates',
    moduleId: 'handover',
    scope: 'project',
    path: 'handover/certificates',
    load: async () => (await import('./certificates-route.lazy')).lazyRoute,
  },
  {
    id: 'handover-certificate',
    moduleId: 'handover',
    scope: 'project',
    path: 'handover/certificates/$tocId',
    load: async () => (await import('./certificate-route.lazy')).lazyRoute,
  },
];
