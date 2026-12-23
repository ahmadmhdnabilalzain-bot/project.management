import type { AttendanceDeviceResponse } from './attendance-device.contract.js';
import type { AttendanceDevice } from './attendance-device.model.js';

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

export function toDeviceResponse(device: AttendanceDevice): AttendanceDeviceResponse {
  return {
    id: device.id,
    projectId: device.projectId,
    locationId: device.locationId,
    kind: device.kind,
    status: device.status,
    mode: device.mode,
    credentialClass: device.credentialClass,
    lastSeq: device.lastSeq,
    rejectedScans: device.rejectedScans,
    isSimulated: device.isSimulated,
    name: device.name,
    ownerOrganisationId: device.ownerOrgId,
    ownerActive: device.ownerActive,
    enrolledBy: device.enrolledBy,
    approvedBy: device.approvedBy,
    approvedAt: iso(device.approvedAt),
    suspendedAt: iso(device.suspendedAt),
    suspendReason: device.suspendReason,
    revokedAt: iso(device.revokedAt),
    revokeReason: device.revokeReason,
    rowVersion: device.rowVersion,
    createdAt: device.createdAt.toISOString(),
    updatedAt: device.updatedAt.toISOString(),
  };
}
