import type { RouteEntry } from '../../app/route-entries';

/** The systems whose requirements are written, the editor of a draft, and an issued revision. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'requirements',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/requirements',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'requirement-draft',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/requirements/drafts/$systemCode',
    load: async () => (await import('./editor-route.lazy')).lazyRoute,
  },
  {
    id: 'requirement-system',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/requirements/$systemId',
    load: async () => (await import('./revision-route.lazy')).lazyRoute,
  },
];
