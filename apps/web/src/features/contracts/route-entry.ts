import type { RouteEntry } from '../../app/route-entries';

/** The contract register, and one contract under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'contracts',
    moduleId: 'contracts',
    scope: 'project',
    path: 'contracts',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'contract',
    moduleId: 'contracts',
    scope: 'project',
    path: 'contracts/$contractId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
