import type { RouteEntry } from '../../app/route-entries';

/** The delivery log, and one delivery under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'deliveries',
    moduleId: 'deliveries',
    scope: 'project',
    path: 'deliveries',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'delivery',
    moduleId: 'deliveries',
    scope: 'project',
    path: 'deliveries/$deliveryId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
