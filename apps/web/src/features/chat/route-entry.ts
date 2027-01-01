import type { RouteEntry } from '../../app/route-entries';

/** The conversations of a project, and one of them open beside the list. */
export const routeEntry: readonly RouteEntry[] = [
  {
    id: 'chat',
    moduleId: 'chat',
    scope: 'project',
    path: 'chat',
    load: async () => (await import('./route.lazy')).lazyRoute,
  },
  {
    id: 'chat-conversation',
    moduleId: 'chat',
    scope: 'project',
    path: 'chat/$conversationId',
    load: async () => (await import('./conversation-route.lazy')).lazyRoute,
  },
];
