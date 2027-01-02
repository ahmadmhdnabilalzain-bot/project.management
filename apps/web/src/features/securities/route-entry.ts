import type { RouteEntry } from '../../app/route-entries';

/** The two registers, and one record under each. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'bonds',
    moduleId: 'securities',
    scope: 'project',
    path: 'bonds',
    load: async () => (await import('./bonds.lazy')).lazyRoute,
  },
  {
    id: 'bond',
    moduleId: 'securities',
    scope: 'project',
    path: 'bonds/$bondId',
    load: async () => (await import('./bond.lazy')).lazyRoute,
  },
  {
    id: 'insurance',
    moduleId: 'securities',
    scope: 'project',
    path: 'insurance',
    load: async () => (await import('./insurance.lazy')).lazyRoute,
  },
  {
    id: 'insurance-policy',
    moduleId: 'securities',
    scope: 'project',
    path: 'insurance/$policyId',
    load: async () => (await import('./policy.lazy')).lazyRoute,
  },
];
