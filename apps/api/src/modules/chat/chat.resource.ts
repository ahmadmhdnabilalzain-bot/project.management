/**
 * What the guard decides on: may the caller use this part of chat on the project. Which
 * conversations they see is row security's answer, and whom they may write to the reach rule's.
 */
import { idParamSchema } from '@pm/contracts';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

export const chatResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = idParamSchema.safeParse((request.params as { projectId?: unknown }).projectId);
  if (principal === undefined || !projectId.success) return undefined;
  // A conversation has no place and no discipline, and a role held to some of them still chats:
  // the caller is asked about one of their own.
  const locationPath = principal.assignments.flatMap((a) => a.locationPrefixes ?? [])[0];
  const discipline = principal.assignments.flatMap((a) => a.disciplines ?? [])[0];
  return {
    tenantId: principal.tenantId,
    projectId: projectId.data,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    ...(locationPath === undefined ? {} : { locationPath }),
    ...(discipline === undefined ? {} : { discipline }),
  };
};
