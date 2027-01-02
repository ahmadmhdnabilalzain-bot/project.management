import type { RouteEntry } from '../../app/route-entries';

/** The permits to work, and one permit under them. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'permits',
    moduleId: 'hse',
    scope: 'project',
    path: 'permits',
    load: async () => (await import('./permits-route.lazy')).lazyRoute,
  },
  {
    id: 'permit',
    moduleId: 'hse',
    scope: 'project',
    path: 'permits/$permitId',
    load: async () => (await import('./permit-route.lazy')).lazyRoute,
  },
];
