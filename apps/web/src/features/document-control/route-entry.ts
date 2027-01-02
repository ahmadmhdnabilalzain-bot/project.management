import type { RouteEntry } from '../../app/route-entries';

/**
 * Project-scoped routes: the register at `/projects/$projectId/document-control`, and one drawing
 * under it. The pages load on demand from the lazy files.
 */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'document-control',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'document-control-add',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/add',
    load: async () => (await import('./add-route.lazy')).lazyRoute,
  },
  {
    id: 'document-control-drawing',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/drawings/$drawingId',
    load: async () => (await import('./drawing-route.lazy')).lazyRoute,
  },
  {
    id: 'document-control-model',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/drawings/$drawingId/model/$revisionId',
    load: async () => (await import('./model-route.lazy')).lazyRoute,
  },
];
