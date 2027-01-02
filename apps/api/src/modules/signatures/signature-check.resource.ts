import { idParamSchema } from '@pm/contracts';
import { decide, type Permission, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';

const first = (list: 'all' | readonly string[] | undefined): string | undefined =>
  list === undefined || list === 'all' ? undefined : list[0];

/**
 * The guard's question on the signature routes: does the caller hold the permission on some record
 * of their company on this project. Which records it reaches depends on the record, so the service
 * decides it again on each one it reads.
 */
const signatureResource =
  (permission: Permission): ResourceResolver =>
  (request: PrincipalRequest) => {
    const principal = getRequestPrincipal(request);
    const projectId = idParamSchema.safeParse(
      (request.params as { projectId?: unknown }).projectId,
    );
    if (principal === undefined || !projectId.success) return undefined;
    const reachable = principal.assignments.map((assignment): ResourceContext => {
      const discipline = first(assignment.disciplines);
      const locationPath = first(assignment.locationPrefixes);
      return {
        tenantId: principal.tenantId,
        projectId: projectId.data,
        ownerOrgId: principal.orgId,
        ...(discipline === undefined ? {} : { discipline }),
        ...(locationPath === undefined ? {} : { locationPath }),
      };
    });
    return (
      reachable.find(
        (resource) => decide({ principal, permission, resource }).effect === 'allow',
      ) ?? reachable[0]
    );
  };

export const verifyResource = signatureResource('signature:verify');
export const revokeResource = signatureResource('signature:revoke');
