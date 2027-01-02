import type { RouteEntry } from '../../app/route-entries';

/** The submission schedule of the project. */
export const routeEntry: RouteEntry = {
  id: 'submission-plan',
  moduleId: 'document-control',
  scope: 'project',
  path: 'document-control/submission-plan',
  load: async () => (await import('./route.lazy')).lazyRoute,
};
