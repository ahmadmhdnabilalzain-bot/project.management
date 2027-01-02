import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../../platform/authz/index.js';
import { submittalResourceOf } from './submittal.access.js';

const first = (list: 'all' | readonly string[] | undefined): string | null =>
  list === undefined || list === 'all' ? null : (list[0] ?? null);

/** One record of the caller's company that each of their role assignments would reach. */
function candidates(principal: Principal, projectId: string): ResourceContext[] {
  return principal.assignments.map((assignment) =>
    submittalResourceOf(principal, projectId, {
      ownerOrgId: principal.orgId,
      disciplineCode: first(assignment.disciplines),
      locationPath: first(assignment.locationPrefixes),
    }),
  );
}

/** Whether the caller holds this permission on some submittal of the project at all. */
export function mayOnSomeSubmittal(
  principal: Principal,
  projectId: string,
  permission: Permission,
): boolean {
  return candidates(principal, projectId).some(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );
}

/**
 * The guard's question on every submittal route: does the caller hold this permission on some
 * submittal of the project at all. Which records it reaches (discipline, location, owning company)
 * depends on the record, so the service decides that again once it has read it
 * (`submittal.access`). No assignment reaching anything means the route is refused.
 */
export function submittalRouteResource(permission: Permission): ResourceResolver {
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
