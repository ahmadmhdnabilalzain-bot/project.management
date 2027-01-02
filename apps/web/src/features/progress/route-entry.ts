import type { RouteEntry } from '../../app/route-entries';

/** The progress page, and the screen a planner loads a baseline programme on. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'progress',
    moduleId: 'progress',
    scope: 'project',
    path: 'progress',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'progress-import',
    moduleId: 'progress',
    scope: 'project',
    path: 'progress/import',
    load: async () => (await import('./import-route.lazy')).lazyRoute,
  },
];
