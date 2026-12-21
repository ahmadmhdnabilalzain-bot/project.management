import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { AttendanceDeviceError } from './attendance-device.errors.js';
import type { AttendanceDevice } from './attendance-device.model.js';
import { overseenOrgIds, type ProjectParty } from './device-rules.js';

/** A device with what the policy check needs to know about its project. */
export type LoadedDevice = AttendanceDevice & { readonly parties: readonly ProjectParty[] };

/** May the caller see devices of `ownerOrgId`? `overseen`: the caller is its main contractor. */
export type DeviceViewPolicy = (ownerOrgId: string, overseen: boolean) => boolean;

/** Loads a device for the policy check (attributes only). Set by the module on start-up. */
type DeviceLoader = (
  tenantId: string,
  projectId: string,
  deviceId: string,
) => Promise<LoadedDevice>;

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

interface OwnedDevices {
  readonly tenantId: string;
  readonly projectId: string;
  readonly ownerOrgId: string;
  readonly id?: string;
  readonly createdBy?: string;
}

/**
 * The attributes the policy decides on. A main contractor acts on a subcontractor's device as the
 * assigned organisation, so an own-organisation condition on a role does not shut it out.
 */
function oversightResource(
  devices: OwnedDevices,
  principal: Principal,
  overseen: boolean,
): ResourceContext {
  return overseen ? { ...devices, assignedOrgId: principal.orgId } : devices;
}

/**
 * The one visibility rule of `list` and `get`: the policy's view decision per owning
 * organisation. Another organisation's devices are visible only to its main contractor, and only
 * to someone who may approve them (design 06: the main contractor approves).
 */
export function deviceViewPolicy(principal: Principal, projectId: string): DeviceViewPolicy {
  return (ownerOrgId, overseen) => {
    const own = ownerOrgId === principal.orgId;
    if (!own && !overseen) {
      return false;
    }
    const devices = { tenantId: principal.tenantId, projectId, ownerOrgId };
    const resource = oversightResource(devices, principal, !own);
    const allows = (permission: Permission): boolean =>
      decide({ principal, permission, resource }).effect === 'allow';
    return allows('attendance_device:view') && (own || allows('attendance_device:approve'));
  };
}

function resolveDevice(options: { readonly overseersToo: boolean }): ResourceResolver {
  return async (request) => {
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
      const own = device.ownerOrgId === principal.orgId;
      const overseen =
        !own && overseenOrgIds(device.parties, principal.orgId).has(device.ownerOrgId);
      // A device the caller may not see is answered as a missing one, on every route and before
      // the request's headers and body are looked at.
      if (!deviceViewPolicy(principal, projectId)(device.ownerOrgId, overseen)) {
        return undefined;
      }
      return oversightResource(
        {
          tenantId: principal.tenantId,
          projectId,
          id: device.id,
          ownerOrgId: device.ownerOrgId,
          createdBy: device.enrolledBy,
        },
        principal,
        options.overseersToo && overseen,
      );
    } catch (error) {
      if (error instanceof AttendanceDeviceError && error.status === 404) {
        return undefined;
      }
      throw error;
    }
  };
}

/** Changing a device (suspend, revoke, credentials): its owning organisation only. */
export const deviceResource: ResourceResolver = resolveDevice({ overseersToo: false });

/** Reading and approving a device: also the main contractor of a subcontractor that owns it. */
export const overseenDeviceResource: ResourceResolver = resolveDevice({ overseersToo: true });
