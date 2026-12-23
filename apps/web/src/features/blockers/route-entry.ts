import type { RouteEntry } from '../../app/route-entries';

/** The blocker register, one blocker under it, and the two forms. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'blockers',
    moduleId: 'blockers',
    scope: 'project',
    path: 'blockers',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'blocker-new',
    moduleId: 'blockers',
    scope: 'project',
    path: 'blockers/new',
    load: async () => (await import('./new-route.lazy')).lazyRoute,
  },
  {
    id: 'blocker',
    moduleId: 'blockers',
    scope: 'project',
    path: 'blockers/$blockerId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
  {
    id: 'blocker-edit',
    moduleId: 'blockers',
    scope: 'project',
    path: 'blockers/$blockerId/edit',
    load: async () => (await import('./edit-route.lazy')).lazyRoute,
  },
];
