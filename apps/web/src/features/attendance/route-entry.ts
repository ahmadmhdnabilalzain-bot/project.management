import type { RouteEntry } from '../../app/route-entries';

/** Today's counts and who is on site, the emergency list, and one day's late and absent. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'attendance',
    moduleId: 'attendance',
    scope: 'project',
    path: 'attendance',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'attendance-muster',
    moduleId: 'attendance',
    scope: 'project',
    path: 'attendance/muster',
    load: async () => (await import('./muster-route.lazy')).lazyRoute,
  },
  {
    id: 'attendance-day',
    moduleId: 'attendance',
    scope: 'project',
    path: 'attendance/day',
    load: async () => (await import('./day-route.lazy')).lazyRoute,
  },
  {
    id: 'attendance-review',
    moduleId: 'attendance',
    scope: 'project',
    path: 'attendance/review',
    load: async () => (await import('./review-route.lazy')).lazyRoute,
  },
  {
    id: 'attendance-devices',
    moduleId: 'attendance',
    scope: 'project',
    path: 'attendance/devices',
    load: async () => (await import('./devices-route.lazy')).lazyRoute,
  },
];
