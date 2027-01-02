import type { RouteEntry } from '../../app/route-entries';

/** The notices, one notice, and the terms and events of a contract. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'contract-notices',
    moduleId: 'commercial-terms',
    scope: 'project',
    path: 'notices',
    load: async () => (await import('./notices.lazy')).lazyRoute,
  },
  {
    id: 'contract-notice',
    moduleId: 'commercial-terms',
    scope: 'project',
    path: 'notices/$noticeId',
    load: async () => (await import('./notice.lazy')).lazyRoute,
  },
  {
    id: 'contract-terms',
    moduleId: 'commercial-terms',
    scope: 'project',
    path: 'contracts/$contractId/terms',
    load: async () => (await import('./terms.lazy')).lazyRoute,
  },
];
