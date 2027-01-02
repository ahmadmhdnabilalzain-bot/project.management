import type { RouteEntry } from '../../app/route-entries';

/** The registers of companies and projects, each with its records. The pages load on demand. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'set-up',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up',
    load: async () => (await import('./index-route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-companies',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/companies',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-company',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/companies/$companyId',
    load: async () => (await import('./company-route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-projects',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/projects',
    load: async () => (await import('./projects-route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-project',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/projects/$projectId',
    load: async () => (await import('./project-route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-participant',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/projects/$projectId/companies/$participantId',
    load: async () => (await import('./participant-route.lazy')).lazyRoute,
  },
  {
    id: 'set-up-structure',
    moduleId: 'tenancy',
    scope: 'app',
    path: '/set-up/projects/$projectId/structure',
    load: async () => (await import('./structure-route.lazy')).lazyRoute,
  },
];
