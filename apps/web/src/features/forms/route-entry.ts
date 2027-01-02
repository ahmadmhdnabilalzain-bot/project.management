import type { RouteEntry } from '../../app/route-entries';

/** The filled-in forms, the choice of a form to start, and one of them. Loaded on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'forms',
    moduleId: 'forms',
    scope: 'project',
    path: 'forms',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'form-new',
    moduleId: 'forms',
    scope: 'project',
    path: 'forms/new',
    load: async () => (await import('./new-route.lazy')).lazyRoute,
  },
  {
    id: 'form',
    moduleId: 'forms',
    scope: 'project',
    path: 'forms/$submissionId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
