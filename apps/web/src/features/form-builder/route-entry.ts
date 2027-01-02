import type { RouteEntry } from '../../app/route-entries';

/** A company's library of form templates and the builder of one of them. Loaded on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'form-templates',
    moduleId: 'forms',
    scope: 'app',
    path: '/form-templates',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'form-template',
    moduleId: 'forms',
    scope: 'app',
    path: '/form-templates/$definitionId',
    load: async () => (await import('./template-route.lazy')).lazyRoute,
  },
];
