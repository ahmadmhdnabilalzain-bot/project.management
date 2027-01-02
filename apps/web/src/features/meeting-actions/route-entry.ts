import type { RouteEntry } from '../../app/route-entries';

/** The actions of every series, and one action under them. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'meeting-actions',
    moduleId: 'site',
    scope: 'project',
    path: 'meeting-actions',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'meeting-action',
    moduleId: 'site',
    scope: 'project',
    path: 'meeting-actions/$actionId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
