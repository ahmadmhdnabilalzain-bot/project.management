import type { RouteEntry } from '../../app/route-entries';

/** The incidents, and one incident under them. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'incidents',
    moduleId: 'hse',
    scope: 'project',
    path: 'incidents',
    load: async () => (await import('./incidents-route.lazy')).lazyRoute,
  },
  {
    id: 'incident',
    moduleId: 'hse',
    scope: 'project',
    path: 'incidents/$incidentId',
    load: async () => (await import('./incident-route.lazy')).lazyRoute,
  },
];
