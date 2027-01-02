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
  {
    id: 'meeting-minutes',
    moduleId: 'site',
    scope: 'project',
    path: 'meetings/$meetingId/minutes',
    load: async () => (await import('./minutes-route.lazy')).lazyRoute,
  },
  {
    id: 'issued-minutes',
    moduleId: 'site',
    scope: 'project',
    path: 'minutes/$minutesId',
    load: async () => (await import('./issued-route.lazy')).lazyRoute,
  },
  {
    id: 'meeting-actions',
    moduleId: 'site',
    scope: 'project',
    path: 'meeting-actions',
    load: async () => (await import('./actions-route.lazy')).lazyRoute,
  },
  {
    id: 'meeting-action',
    moduleId: 'site',
    scope: 'project',
    path: 'meeting-actions/$actionId',
    load: async () => (await import('./action-route.lazy')).lazyRoute,
  },
];
