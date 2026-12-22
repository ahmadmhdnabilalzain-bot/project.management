import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { idParamSchema } from './blocker.contract.js';
import { blockerResource } from './blocker.visibility.js';

/** Loads the path of a live location of the project. Set by the module on start-up. */
type LocationLoader = (
  tenantId: string,
  projectId: string,
  locationId: string,
) => Promise<string | null>;

let loadLocation: LocationLoader | undefined;

export function setLocationLoader(loader: LocationLoader | undefined): void {
  loadLocation = loader;
}

function target(request: PrincipalRequest): { principal: Principal; projectId: string } | null {
  const principal = getRequestPrincipal(request);
  const projectId = idParamSchema.safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? null
    : { principal, projectId: projectId.data };
}

/**
 * Reads have no single location, and a location-limited role (A4) is refused a resource without
 * one. So the guard asks "may the caller do this anywhere in the project": the project as a whole
 * first, then each of the caller's own locations. The service then filters row by row.
 */
export function anywhere(
  principal: Principal,
  projectId: string,
  permission: Permission,
): ResourceContext {
  const paths = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  const candidates = paths.map((path) => blockerResource(principal, projectId, path));
  const allowed = candidates.find(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );
  return allowed ?? blockerResource(principal, projectId);
}

export const readResource: ResourceResolver = (request) => {
  const at = target(request);
  return at === null ? undefined : anywhere(at.principal, at.projectId, 'blocker:view');
};

/** A raise is decided at the location it names. */
export const raiseResource: ResourceResolver = async (request) => {
  const at = target(request);
  if (at === null) return undefined;
  const { locationId } = (request.body ?? {}) as { locationId?: unknown };
  const id = idParamSchema.safeParse(locationId);
  const path =
    id.success && loadLocation !== undefined
      ? await loadLocation(at.principal.tenantId, at.projectId, id.data)
      : null;
  return path === null
    ? anywhere(at.principal, at.projectId, 'blocker:create')
    : blockerResource(at.principal, at.projectId, path);
};
