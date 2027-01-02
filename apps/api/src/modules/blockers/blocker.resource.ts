import { idParamSchema } from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { anywhere, blockerResources } from './blocker.visibility.js';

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

/** For a route that names no location: the service narrows to the record. */
const projectResource =
  (permission: Permission): ResourceResolver =>
  (request) => {
    const at = target(request);
    return at === null ? undefined : anywhere(at.principal, at.projectId, permission);
  };

export const choicesResource = projectResource('blocker:create');
export const readResource = projectResource('blocker:view');
export const editResource = projectResource('blocker:edit');
export const acknowledgeResource = projectResource('blocker:acknowledge');
export const closeResource = projectResource('blocker:close');
export const assignResource = projectResource('blocker:assign');

/** A raise is decided at the location it names. */
export const raiseResource: ResourceResolver = async (request) => {
  const at = target(request);
  if (at === null) return undefined;
  const { locationId, discipline } = (request.body ?? {}) as {
    locationId?: unknown;
    discipline?: unknown;
  };
  const id = idParamSchema.safeParse(locationId);
  const path =
    id.success && loadLocation !== undefined
      ? await loadLocation(at.principal.tenantId, at.projectId, id.data)
      : null;
  if (path === null) return anywhere(at.principal, at.projectId, 'blocker:create');
  // A discipline taken from the source record is not known here; the service checks it.
  const readings = blockerResources(at.principal, at.projectId, {
    locationPath: path,
    discipline: typeof discipline === 'string' ? discipline : null,
  });
  return (
    readings.find(
      (resource) =>
        decide({ principal: at.principal, permission: 'blocker:create', resource }).effect ===
        'allow',
    ) ?? readings[0]
  );
};
