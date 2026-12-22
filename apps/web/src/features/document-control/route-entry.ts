import type { RouteEntry } from '../../app/route-entries';

/** Project-scoped route: `/projects/$projectId/document-control`. The page loads on demand from `route.lazy.tsx`. */
export const routeEntry: RouteEntry = {
  id: 'document-control',
  moduleId: 'document-control',
  scope: 'project',
  path: 'document-control',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
