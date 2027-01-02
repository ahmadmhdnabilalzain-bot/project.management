import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';

interface Subject {
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
}

/**
 * A hint is always its reader's own company's, so the owner named to the policy is the caller's
 * company; the discipline and location are the reviewed revision's.
 */
export function hintResourceOf(
  principal: Principal,
  projectId: string,
  subject: Subject,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    ...(subject.disciplineCode === null ? {} : { discipline: subject.disciplineCode }),
    ...(subject.locationPath === null ? {} : { locationPath: subject.locationPath }),
  };
}

export type HintAccess = (permission: Permission, subject: Subject) => boolean;

export const hintAccess =
  (principal: Principal, projectId: string): HintAccess =>
  (permission, subject) =>
    decide({ principal, permission, resource: hintResourceOf(principal, projectId, subject) })
      .effect === 'allow';

const first = (list: 'all' | readonly string[] | undefined): string | null =>
  list === undefined || list === 'all' ? null : (list[0] ?? null);

/** The guard's question: may the caller do this on something of the project at all. */
export function hintRouteResource(permission: Permission): ResourceResolver {
  return (request: PrincipalRequest) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) return undefined;
    const reachable = principal.assignments.map((assignment) =>
      hintResourceOf(principal, projectId, {
        disciplineCode: first(assignment.disciplines),
        locationPath: first(assignment.locationPrefixes),
      }),
    );
    return (
      reachable.find(
        (resource) => decide({ principal, permission, resource }).effect === 'allow',
      ) ?? reachable[0]
    );
  };
}
