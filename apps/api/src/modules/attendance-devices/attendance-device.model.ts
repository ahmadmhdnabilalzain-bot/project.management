import type {
  CredentialClass,
  DeviceKind,
  DeviceMode,
  DeviceReason,
  DeviceStatus,
} from '../../platform/database/schema/index.js';

/** A device as the service and the controller see it (domain shape, dates as `Date`). */
export interface AttendanceDevice {
  readonly id: string;
  readonly projectId: string;
  readonly locationId: string;
  readonly kind: DeviceKind;
  readonly status: DeviceStatus;
  readonly mode: DeviceMode;
  readonly credentialClass: CredentialClass;
  readonly lastSeq: number;
  readonly isSimulated: boolean;
  readonly name: string;
  readonly ownerOrgId: string;
  /** The owning organisation has an active participation on the device's project. */
  readonly ownerActive: boolean;
  /** Scans the platform refused and kept for this device. */
  readonly rejectedScans: number;
  readonly clientId: string;
  readonly enrolFingerprint: string;
  readonly enrolledBy: string;
  readonly approvedBy: string | null;
  readonly approvedAt: Date | null;
  readonly suspendedBy: string | null;
  readonly suspendedAt: Date | null;
  readonly suspendReason: DeviceReason | null;
  readonly revokedAt: Date | null;
  readonly revokeReason: DeviceReason | null;
  readonly rowVersion: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The caller of a registry operation: identity and organisation from the verified principal. */
export interface DeviceCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}
