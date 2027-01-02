import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../../platform/authz/index.js';

const first = (list: 'all' | readonly string[] | undefined): string | null =>
  list === undefined || list === 'all' ? null : (list[0] ?? null);

/** One record of the caller's company that each of their role assignments would reach. */
function candidates(principal: Principal, projectId: string): ResourceContext[] {
  return principal.assignments.map((assignment) => {
    const discipline = first(assignment.disciplines);
    const locationPath = first(assignment.locationPrefixes);
    return {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      assignedOrgId: principal.orgId,
      ...(discipline === null ? {} : { discipline }),
      ...(locationPath === null ? {} : { locationPath }),
    };
  });
}

/** The guard's question: whether the roles give `permission` on any request of the project. */
export const holdsOnSomeRequest = (
  principal: Principal,
  projectId: string,
  permission: Permission,
): boolean =>
  candidates(principal, projectId).some(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );

/** Whether the person may answer any request of the project at all. */
export const mayAnswerSomething = (principal: Principal, projectId: string): boolean =>
  principal.suspended !== true && holdsOnSomeRequest(principal, projectId, 'rfi:respond');

/**
 * The guard's question on every RFI route: does the caller hold this permission on some request of
 * the project at all. Which records it reaches is decided by the service once it has read one.
 */
export function rfiRouteResource(permission: Permission): ResourceResolver {
  return (request: PrincipalRequest) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) return undefined;
    const reachable = candidates(principal, projectId);
    return (
      reachable.find(
        (resource) => decide({ principal, permission, resource }).effect === 'allow',
      ) ?? reachable[0]
    );
  };
}
