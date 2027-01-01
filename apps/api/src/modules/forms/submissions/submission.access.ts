import type { FormDefinition } from '@pm/forms';
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../../platform/authz/index.js';

/** What the policy needs to know of a filled-in form, or of one about to be started. */
export interface SubmissionAttributes {
  readonly id?: string | undefined;
  readonly ownerOrgId: string;
  readonly createdBy?: string | null | undefined;
  readonly locationPath: string | null;
}

export function submissionResource(
  principal: Principal,
  projectId: string,
  record: SubmissionAttributes,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: record.ownerOrgId,
    // A company sees a form only because it holds a grant on it.
    assignedOrgId: principal.orgId,
    ...(record.id === undefined ? {} : { id: record.id }),
    ...(record.createdBy ? { createdBy: record.createdBy } : {}),
    ...(record.locationPath === null ? {} : { locationPath: record.locationPath }),
  };
}

/** Reading is by grant; every change is the filling company's own. */
export function may(
  principal: Principal,
  permission: Permission,
  projectId: string,
  record: SubmissionAttributes,
): boolean {
  if (permission !== 'form_submission:view' && record.ownerOrgId !== principal.orgId) return false;
  const resource = submissionResource(principal, projectId, record);
  return decide({ principal, permission, resource }).effect === 'allow';
}

/** The form says which kinds of company fill it in. */
export const fillsIn = (principal: Principal, definition: FormDefinition): boolean =>
  definition.audience.parties.includes(principal.partyType);

/**
 * The guard's question on every route: does the caller hold the permission on some form of the
 * project at all. Which records it reaches is decided by the service once it has read one.
 */
export function submissionRouteResource(permission: Permission): ResourceResolver {
  return (request: PrincipalRequest) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) return undefined;
    const reachable = principal.assignments.map((assignment) => {
      const prefixes = assignment.locationPrefixes;
      return submissionResource(principal, projectId, {
        ownerOrgId: principal.orgId,
        locationPath: prefixes === undefined || prefixes === 'all' ? null : (prefixes[0] ?? null),
      });
    });
    return (
      reachable.find(
        (resource) => decide({ principal, permission, resource }).effect === 'allow',
      ) ?? reachable[0]
    );
  };
}
