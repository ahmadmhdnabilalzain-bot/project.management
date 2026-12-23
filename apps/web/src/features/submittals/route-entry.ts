import type { RouteEntry } from '../../app/route-entries';

/** The submittal register, and one submittal under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'submittals',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/submittals',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'submittal',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/submittals/$submittalId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
