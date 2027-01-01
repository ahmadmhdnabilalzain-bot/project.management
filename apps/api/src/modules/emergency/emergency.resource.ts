import { idParamSchema } from '@pm/contracts';
import type { Permission, ResourceContext } from '@pm/policy';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/** The tree of a project, as the policy sees it: one document for the whole site. */
export function treeResource(
  principal: { readonly tenantId: string; readonly orgId: string },
  projectId: string,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    resourceType: 'emergency_plan',
    dimensions: 'none',
  };
}

/** Whether the caller's roles give the permission at all; which company may edit is the service's. */
export const emergencyResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = idParamSchema.safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : treeResource(principal, projectId.data);
};

export const VIEW: Permission = 'emergency_plan:view';
export const EDIT: Permission = 'emergency_plan:edit';
