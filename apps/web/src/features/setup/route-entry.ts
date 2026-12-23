import type { RouteEntry } from '../../app/route-entries';

/** The register of companies, and one company under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'set-up-companies',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/companies',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-company',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/companies/$companyId',
    load: async () => (await import('./company-route.lazy')).lazyRoute,
  },
];
