import type { RouteEntry } from '../../app/route-entries';

/** The register of approved samples, and one entry under it. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'approved-samples',
    moduleId: 'samples',
    scope: 'project',
    path: 'samples',
    load: async () => (await import('./register/route.lazy')).lazyRoute,
  },
  {
    id: 'approved-sample',
    moduleId: 'samples',
    scope: 'project',
    path: 'samples/$approvedSampleId',
    load: async () => (await import('./register/record-route.lazy')).lazyRoute,
  },
];
