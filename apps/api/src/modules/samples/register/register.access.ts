import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../../platform/authz/index.js';

/** What decides who may change one register entry. */
export interface EntryAttributes {
  readonly disciplineCode: string | null;
  /** The places it applies to; none for the whole project. */
  readonly locationPaths: readonly string[];
  readonly responsibleOrgId: string;
  readonly submittedByOrgId: string;
  readonly approvedByOrgId: string;
}

export interface RegisterAccess {
  /** A suspended company neither reads nor writes the register. */
  readonly mayRead: boolean;
  may(
    permission: 'approved_sample:edit' | 'approved_sample:withdraw',
    entry: EntryAttributes,
  ): boolean;
}

/**
 * A company is assigned to an entry when it sent the sample, answers for the material or approved
 * it. A person's disciplines and places narrow that: every place the entry applies to must be
 * within reach, and an entry for the whole project is for those without a place limit.
 */
export function registerAccess(principal: Principal, projectId: string): RegisterAccess {
  return {
    mayRead: principal.suspended !== true,
    may(permission, entry) {
      const parties = [entry.submittedByOrgId, entry.responsibleOrgId, entry.approvedByOrgId];
      if (!parties.includes(principal.orgId)) return false;
      const paths = entry.locationPaths.length > 0 ? entry.locationPaths : [null];
      return paths.every((locationPath) => {
        const resource: ResourceContext = {
          tenantId: principal.tenantId,
          projectId,
          ownerOrgId: principal.orgId,
          assignedOrgId: principal.orgId,
          ...(entry.disciplineCode === null ? {} : { discipline: entry.disciplineCode }),
          ...(locationPath === null ? {} : { locationPath }),
        };
        return decide({ principal, permission, resource }).effect === 'allow';
      });
    },
  };
}

const first = (list: 'all' | readonly string[] | undefined): string | undefined =>
  list === undefined || list === 'all' ? undefined : list[0];

/**
 * The guard's question: does the caller hold this permission on the register of this project at
 * all. The service asks again once it has read the entry.
 */
export function registerRouteResource(permission: Permission): ResourceResolver {
  return (request: PrincipalRequest) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) return undefined;
    const candidates = principal.assignments.map((assignment): ResourceContext => {
      const discipline = first(assignment.disciplines);
      const locationPath = first(assignment.locationPrefixes);
      return {
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        assignedOrgId: principal.orgId,
        ...(discipline === undefined ? {} : { discipline }),
        ...(locationPath === undefined ? {} : { locationPath }),
      };
    });
    return (
      candidates.find(
        (resource) => decide({ principal, permission, resource }).effect === 'allow',
      ) ?? candidates[0]
    );
  };
}
