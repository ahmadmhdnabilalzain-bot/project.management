import type { ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { AttendanceDeviceError } from './attendance-device.errors.js';
import type { AttendanceDevice } from './attendance-device.model.js';

/** Loads a device for the policy check (attributes only). Set by the module on start-up. */
type DeviceLoader = (
  tenantId: string,
  projectId: string,
  deviceId: string,
) => Promise<AttendanceDevice>;

let loadDevice: DeviceLoader | undefined;

/**
 * `@RequirePermission` resolvers are plain functions, so the module hands the loader over once at
 * start-up. Until then device-specific routes resolve to "not found" (fail closed).
 */
export function setDeviceLoader(loader: DeviceLoader | undefined): void {
  loadDevice = loader;
}

function params(request: PrincipalRequest): { projectId?: string; deviceId?: string } {
  return request.params as { projectId?: string; deviceId?: string };
}

/**
 * Enrol and list: the project is the resource and the caller's own organisation is the owner of
 * anything they enrol, so the policy's party scope applies to the organisation doing the work.
 */
export const projectResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = params(request);
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

/** One device: its owner organisation comes from the record. A missing or hidden one is 404. */
export const deviceResource: ResourceResolver = async (
  request,
): Promise<ResourceContext | undefined> => {
  const principal = getRequestPrincipal(request);
  const { projectId, deviceId } = params(request);
  if (
    principal === undefined ||
    projectId === undefined ||
    deviceId === undefined ||
    loadDevice === undefined
  ) {
    return undefined;
  }
  try {
    const device = await loadDevice(principal.tenantId, projectId, deviceId);
    return {
      tenantId: principal.tenantId,
      projectId,
      id: device.id,
      ownerOrgId: device.ownerOrgId,
      createdBy: device.enrolledBy,
    };
  } catch (error) {
    if (error instanceof AttendanceDeviceError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
};
