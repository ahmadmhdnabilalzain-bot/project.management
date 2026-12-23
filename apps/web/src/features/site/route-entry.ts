import type { RouteEntry } from '../../app/route-entries';

/** The weather of the site and its reporting settings. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'site-weather',
    moduleId: 'site',
    scope: 'project',
    path: 'site/weather',
    load: async () => (await import('./weather-route.lazy')).lazyRoute,
  },
  {
    id: 'site-settings',
    moduleId: 'site',
    scope: 'project',
    path: 'site/settings',
    load: async () => (await import('./settings-route.lazy')).lazyRoute,
  },
];
