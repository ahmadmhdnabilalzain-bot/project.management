import type { RouteEntry } from '../../app/route-entries';

/** The page loads on demand. The path is that of `paths.ts`; an entry imports types only. */
export const routeEntry: RouteEntry = {
  id: 'company-pay-runs',
  moduleId: 'payroll',
  scope: 'app',
  path: '/company/pay-runs',
  load: async () => (await import('./pay-run-route.lazy')).lazyRoute,
};
