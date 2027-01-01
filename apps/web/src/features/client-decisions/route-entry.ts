import type { RouteEntry } from '../../app/route-entries';

/** The register of client decisions, and one decision under it. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'client-decisions',
    moduleId: 'client-decisions',
    scope: 'project',
    path: 'client-decisions',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'client-decision',
    moduleId: 'client-decisions',
    scope: 'project',
    path: 'client-decisions/$decisionId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
