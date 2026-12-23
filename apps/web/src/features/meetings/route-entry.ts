import type { RouteEntry } from '../../app/route-entries';

/** The schedule, one meeting, and the meetings of one series. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'meetings',
    moduleId: 'site',
    scope: 'project',
    path: 'meetings',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'meeting',
    moduleId: 'site',
    scope: 'project',
    path: 'meetings/$meetingId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
  {
    id: 'meeting-series',
    moduleId: 'site',
    scope: 'project',
    path: 'meeting-series/$seriesId',
    load: async () => (await import('./series-route.lazy')).lazyRoute,
  },
];
