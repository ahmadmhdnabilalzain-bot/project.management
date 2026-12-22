import type { ResourceContext } from '@pm/policy';
import { z } from 'zod';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { maySee, type TemplateOwner, viewerOf } from './template-access.js';

/** Which record a route names. */
export type TemplateRef = { readonly definitionId: string } | { readonly versionId: string };

/** Reads the owner under the tenant's row security; undefined when there is no such record. */
type OwnerLoader = (tenantId: string, ref: TemplateRef) => Promise<TemplateOwner | undefined>;

let loadOwner: OwnerLoader | undefined;

/**
 * `@RequirePermission` resolvers are plain functions, so the module hands the loader over once at
 * start-up. Until then the routes on one template answer "not found" (fail closed).
 */
export function setTemplateOwnerLoader(loader: OwnerLoader | undefined): void {
  loadOwner = loader;
}

/** A template is of no trade and no area, so a role limited to either still reads it. */
const NO_DIMENSIONS = { resourceType: 'form_template', dimensions: 'none' } as const;

/**
 * Form templates belong to the tenant, not to a project, so only a role held for the whole tenant
 * reaches them. Listing and creating: what the caller creates is their organisation's own.
 */
export const formTemplateResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  return principal === undefined
    ? undefined
    : { tenantId: principal.tenantId, ownerOrgId: principal.orgId, ...NO_DIMENSIONS };
};

/**
 * Every route on one template or version: the record's owner is the resource's owner, so a change
 * by anyone else is refused. A template the caller may not see is answered as a missing one.
 */
function ownedBy(param: 'definitionId' | 'versionId'): ResourceResolver {
  return async (request: PrincipalRequest): Promise<ResourceContext | undefined> => {
    const principal = getRequestPrincipal(request);
    if (principal === undefined || loadOwner === undefined) return undefined;
    const id = (request.params as Partial<Record<typeof param, string>>)[param];
    // Not an id: nothing to read. The validation pipe answers 400 after the permission check.
    if (!z.uuid().safeParse(id).success) return formTemplateResource(request);
    const ref = { [param]: id } as unknown as TemplateRef;
    const owner = await loadOwner(principal.tenantId, ref);
    return owner === undefined || !maySee(viewerOf(principal), owner)
      ? undefined
      : { tenantId: principal.tenantId, ownerOrgId: owner.ownerOrgId, ...NO_DIMENSIONS };
  };
}

export const definitionResource = ownedBy('definitionId');
export const versionResource = ownedBy('versionId');

/** The forms a project uses: the project is the resource. */
export const projectFormsResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  return principal === undefined || projectId === undefined
    ? undefined
    : { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId, ...NO_DIMENSIONS };
};
