import type { RouteEntry } from '../../app/route-entries';

/**
 * What waits for the person, across projects, and the dashboard of one project. The pages load on
 * demand from their lazy files.
 */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'dashboard',
    moduleId: 'workflow',
    scope: 'app',
    path: '/my-work',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'project-dashboard',
    moduleId: 'dashboards',
    scope: 'project',
    path: 'dashboard',
    load: async () => (await import('./project-route.lazy')).lazyRoute,
  },
];
