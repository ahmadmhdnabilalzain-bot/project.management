import type { RouteEntry } from '../../app/route-entries';

/** The register of claims for time, and one claim under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'eot-claims',
    moduleId: 'variations',
    scope: 'project',
    path: 'eot-claims',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'eot-claim',
    moduleId: 'variations',
    scope: 'project',
    path: 'eot-claims/$eotClaimId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
