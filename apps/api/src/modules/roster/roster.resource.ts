import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import { ownRoster } from './roster.access.js';

/**
 * The resource of every roster route: the project, with the caller's own organisation as the
 * holder. The routes reach no other organisation's rows, so there is no other owner to load.
 */
export const rosterResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  return ownRoster(principal, projectId);
};
