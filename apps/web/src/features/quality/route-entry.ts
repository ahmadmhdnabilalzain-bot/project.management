import type { RouteEntry } from '../../app/route-entries';

/** Each kind of inspection: its register, and one request under it. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'quality',
    moduleId: 'quality',
    scope: 'project',
    path: 'quality',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'inspection',
    moduleId: 'quality',
    scope: 'project',
    path: 'quality/inspections/$inspectionId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
  {
    id: 'material-inspections',
    moduleId: 'quality',
    scope: 'project',
    path: 'quality/materials',
    load: async () => (await import('./material-route.lazy')).lazyRoute,
  },
  {
    id: 'material-inspection',
    moduleId: 'quality',
    scope: 'project',
    path: 'quality/materials/$inspectionId',
    load: async () => (await import('./material-record-route.lazy')).lazyRoute,
  },
];
