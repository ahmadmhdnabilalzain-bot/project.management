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

/** Whether the person may confirm receipt of any record of the project at all. */
export const mayReceiveSomething = (principal: Principal, projectId: string): boolean =>
  principal.suspended !== true &&
  candidates(principal, projectId).some(
    (resource) =>
      decide({ principal, permission: 'correspondence:acknowledge', resource }).effect === 'allow',
  );

/**
 * The guard's question on every route: does the caller hold this permission on some record of the
 * project at all. Which records it reaches is decided by the service once it has read one.
 */
export function correspondenceRouteResource(permission: Permission): ResourceResolver {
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
