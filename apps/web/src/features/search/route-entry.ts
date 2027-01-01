import type { RouteEntry } from '../../app/route-entries';

/** One search over the project's records. The page loads on demand. */
export const routeEntry: RouteEntry = {
  id: 'search',
  // Search belongs to no module that can be switched off; what it finds follows each module.
  moduleId: 'project-structure',
  scope: 'project',
  path: 'search',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
