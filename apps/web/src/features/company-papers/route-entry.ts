import type { RouteEntry } from '../../app/route-entries';

const entry = (id: string, path: string, load: RouteEntry['load']): RouteEntry => ({
  id,
  moduleId: 'staff-documents',
  scope: 'app',
  path,
  load,
});

/** The pages load on demand. The paths are those of `paths.ts`; an entry imports types only. */
export const routeEntry: readonly RouteEntry[] = [
  entry(
    'company-people',
    '/company/people',
    async () => (await import('./people-route.lazy')).lazyRoute,
  ),
  entry(
    'company-person',
    '/company/people/$personId',
    async () => (await import('./person-route.lazy')).lazyRoute,
  ),
  entry(
    'company-papers',
    '/company/papers',
    async () => (await import('./papers-route.lazy')).lazyRoute,
  ),
  entry(
    'company-pro-cases',
    '/company/pro-cases',
    async () => (await import('./cases-route.lazy')).lazyRoute,
  ),
  entry(
    'company-pro-case',
    '/company/pro-cases/$caseId',
    async () => (await import('./case-route.lazy')).lazyRoute,
  ),
  entry(
    'company-expiry',
    '/company/expiry',
    async () => (await import('./expiry-route.lazy')).lazyRoute,
  ),
];
