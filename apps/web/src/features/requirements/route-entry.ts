import type { RouteEntry } from '../../app/route-entries';

/** What the specification asks to be submitted. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'required-submittals',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/required-submittals',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
];
