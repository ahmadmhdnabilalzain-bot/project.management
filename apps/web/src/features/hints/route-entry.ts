import type { RouteEntry } from '../../app/route-entries';

/** Where the host's administrator switches the hints on. The page loads on demand. */
export const routeEntry: RouteEntry = {
  id: 'ai-hints',
  moduleId: 'hints',
  scope: 'app',
  path: '/ai-hints',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
