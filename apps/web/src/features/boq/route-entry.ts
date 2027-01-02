import type { RouteEntry } from '../../app/route-entries';

/** The bills of quantities of the caller's company, and one bill. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'boq',
    moduleId: 'boq',
    scope: 'project',
    path: 'boq',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'boq-bill',
    moduleId: 'boq',
    scope: 'project',
    path: 'boq/$billId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
  {
    id: 'boq-measure',
    moduleId: 'boq',
    scope: 'project',
    path: 'boq/measure/$drawingId/$revisionId',
    load: async () => (await import('./measure/measure-route.lazy')).lazyRoute,
  },
];
