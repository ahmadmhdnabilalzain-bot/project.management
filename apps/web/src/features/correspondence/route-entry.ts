import type { RouteEntry } from '../../app/route-entries';

/** The log of instructions, letters and memos, and one record under it. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'correspondence',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/correspondence',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'correspondence-record',
    moduleId: 'document-control',
    scope: 'project',
    path: 'document-control/correspondence/$correspondenceId',
    load: async () => (await import('./record-route.lazy')).lazyRoute,
  },
];
