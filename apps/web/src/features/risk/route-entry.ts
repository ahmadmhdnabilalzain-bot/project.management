import type { RouteEntry } from '../../app/route-entries';

/** The risk register, and one risk under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'risks',
    moduleId: 'risk',
    scope: 'project',
    path: 'risks',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'risk',
    moduleId: 'risk',
    scope: 'project',
    path: 'risks/$riskId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
