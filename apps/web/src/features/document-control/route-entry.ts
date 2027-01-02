import type { RouteEntry } from '../../app/route-entries';

/**
 * The register at `/projects/$projectId/document-control`, one drawing under it, and the address a
 * printed code opens. The pages load on demand from the lazy files.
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
    // The short address printed in a drawing's QR code: it names no project.
    id: 'document-control-scan',
    moduleId: 'document-control',
    scope: 'app',
    path: '/q/$token',
    load: async () => (await import('./scan-route.lazy')).lazyRoute,
  },
];
