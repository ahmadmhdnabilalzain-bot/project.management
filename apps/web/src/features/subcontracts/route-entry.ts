import type { RouteEntry } from '../../app/route-entries';

/** The subcontracts, one of them, and one back-charge. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'subcontracts',
    moduleId: 'subcontracts',
    scope: 'project',
    path: 'subcontracts',
    load: async () => (await import('./subcontracts.lazy')).lazyRoute,
  },
  {
    id: 'subcontract',
    moduleId: 'subcontracts',
    scope: 'project',
    path: 'subcontracts/$contractId',
    load: async () => (await import('./subcontract.lazy')).lazyRoute,
  },
  {
    id: 'back-charge',
    moduleId: 'subcontracts',
    scope: 'project',
    path: 'back-charges/$backChargeId',
    load: async () => (await import('./back-charge.lazy')).lazyRoute,
  },
];
