import type { FormDefinition } from '@pm/forms';
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../../platform/authz/index.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';

/** What the policy needs to know of a filled-in form, or of one about to be started. */
export interface SubmissionAttributes {
  readonly id?: string | undefined;
  readonly ownerOrgId: string;
  readonly createdBy?: string | null | undefined;
  readonly locationPath: string | null;
  /** Set while submitting a form that asks for its place: a person limited to places needs one. */
  readonly placeDue?: boolean;
}

/**
 * A form has no discipline. It has a place once one is chosen, and until then none to be judged
 * by, except where the form asks for one and it is being submitted.
 */
export function submissionDimensions({
  locationPath,
  placeDue,
}: Pick<SubmissionAttributes, 'locationPath' | 'placeDue'>) {
  return {
    resourceType: FORM_SUBMISSION_RECORD_TYPE,
    dimensions: locationPath === null && placeDue !== true ? 'none' : 'no_discipline',
    ...(locationPath === null ? {} : { locationPath }),
  } as const;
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
    ...submissionDimensions(record),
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

/** As {@link may}, and for every place the answers name, not only the one the form is about. */
export const mayAt = (
  principal: Principal,
  permission: Permission,
  projectId: string,
  record: SubmissionAttributes,
  placePaths: readonly string[],
): boolean =>
  may(principal, permission, projectId, record) &&
  placePaths.every((locationPath) =>
    may(principal, permission, projectId, { ...record, locationPath }),
  );

/** A signature field may name the kind of company that signs it. */
export const maySign = (
  principal: Principal,
  permission: Permission,
  projectId: string,
  record: SubmissionAttributes,
  party: string | undefined,
): boolean =>
  (party === undefined || party === principal.partyType) &&
  may(principal, permission, projectId, record);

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
