import type { RouteEntry } from '../../app/route-entries';

const entry = (id: string, path: string, load: RouteEntry['load']): RouteEntry => ({
  id,
  moduleId: 'authority-approvals',
  scope: 'project',
  path,
  load,
});

/** The register, one approval, the visits and one visit. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  entry(
    'authorities',
    'authorities',
    async () => (await import('./register-route.lazy')).lazyRoute,
  ),
  entry(
    'authority-requirement',
    'authorities/requirements/$requirementId',
    async () => (await import('./requirement-route.lazy')).lazyRoute,
  ),
  entry(
    'authority-visits',
    'authorities/visits',
    async () => (await import('./visits-route.lazy')).lazyRoute,
  ),
  entry(
    'authority-visit',
    'authorities/visits/$inspectionId',
    async () => (await import('./visit-route.lazy')).lazyRoute,
  ),
];
