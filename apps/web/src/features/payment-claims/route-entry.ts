import type { RouteEntry } from '../../app/route-entries';

/** The payment claim register, and one claim under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'payment-claims',
    moduleId: 'payment-claims',
    scope: 'project',
    path: 'payment-claims',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'payment-claim',
    moduleId: 'payment-claims',
    scope: 'project',
    path: 'payment-claims/$claimId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
