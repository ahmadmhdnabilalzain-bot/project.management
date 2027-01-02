import type { RouteEntry } from '../../app/route-entries';

/** The plant register, and one machine under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'plant',
    moduleId: 'plant',
    scope: 'project',
    path: 'plant',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'plant-certificates',
    moduleId: 'plant',
    scope: 'project',
    path: 'plant/certificates',
    load: async () => (await import('./board-route.lazy')).lazyRoute,
  },
  {
    id: 'plant-asset',
    moduleId: 'plant',
    scope: 'project',
    path: 'plant/$assetId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
