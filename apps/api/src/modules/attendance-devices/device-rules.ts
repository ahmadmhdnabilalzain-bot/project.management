import type { AccessMode, PartyType } from '@pm/contracts';
import { createHash } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';
import type {
  CredentialClass,
  DeviceKind,
  DeviceMode,
  DeviceReason,
  DeviceStatus,
} from '../../platform/database/schema/index.js';
import { AttendanceDeviceError, DEVICE_ERROR_REASONS } from './attendance-device.errors.js';

/** What the lifecycle rules need to know about a device. */
export interface DeviceLifecycleState {
  readonly status: DeviceStatus;
  readonly enrolledBy: string;
}

/**
 * Two-person activation (ADR-0010 D1, spec 06 R-54): a pending device becomes active only when a
 * DIFFERENT user approves it. There is no tenant option to skip this for any kind in slice 1
 * (the kinds kiosk, biometric, face and turnstile can never skip it; the database also checks it).
 *
 * Order matters: a state error is reported before a duty error, so an approver of an already
 * active device is told the device is not pending rather than being refused as the enroller.
 */
export function assertCanApprove(device: DeviceLifecycleState, approverUserId: string): void {
  if (device.status !== 'pending') {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.stateInvalid,
      'Only a pending device can be approved.',
    );
  }
  if (approverUserId === device.enrolledBy) {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.separationOfDuties,
      'The person who enrolled a device cannot approve it.',
    );
  }
}

/**
 * A device stopped for one of these reasons is in the wrong hands from that moment: its secret is
 * retired when it is suspended or revoked, and it is never resumed.
 */
const CREDENTIAL_RETIRING_REASONS: readonly DeviceReason[] = ['lost', 'stolen', 'compromised'];

export function retiresCredential(reason: DeviceReason): boolean {
  return CREDENTIAL_RETIRING_REASONS.includes(reason);
}

/** The second half of the two-person rule: whoever stopped a device cannot start it again. */
export function assertCanResume(
  device: DeviceLifecycleState & {
    readonly suspendedBy: string | null;
    readonly suspendReason: DeviceReason | null;
  },
  userId: string,
): void {
  if (device.status !== 'suspended') {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.stateInvalid,
      'Only a suspended device can be resumed.',
    );
  }
  if (device.suspendReason !== null && retiresCredential(device.suspendReason)) {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.stateInvalid,
      'A device suspended as lost, stolen or compromised cannot be resumed: revoke it and register the device again.',
    );
  }
  if (userId === device.suspendedBy) {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.separationOfDuties,
      'The person who suspended a device cannot resume it.',
    );
  }
}

export function assertCanSuspend(device: DeviceLifecycleState): void {
  if (device.status !== 'active') {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.stateInvalid,
      'Only an active device can be suspended.',
    );
  }
}

/** Revocation is terminal and allowed from every state except revoked itself. */
export function assertCanRevoke(device: DeviceLifecycleState): void {
  if (device.status === 'revoked') {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.stateInvalid,
      'The device is already revoked.',
    );
  }
}

/** One organisation's place on a project, whatever its status. */
export interface ProjectParty {
  readonly organisationId: string;
  readonly partyType: PartyType;
  readonly accessMode: AccessMode;
  /** The participation is `active` and not deleted. */
  readonly active: boolean;
}

/** True when the organisation has an active participation: enrol and approve need it. */
export function isActiveOnProject(parties: readonly ProjectParty[], orgId: string): boolean {
  return parties.some((party) => party.organisationId === orgId && party.active);
}

/**
 * The organisations whose devices `orgId` sees and can stop beyond its own: those on record only on
 * this project (a record-only participation in any status, and no active one with a login), and only
 * when `orgId` is the project's active **main** contractor (RULINGS §12: not an enabling contractor;
 * §14). A suspended or removed employer stays in the set, so its devices can still be suspended and
 * revoked; enrolling and approving also need `isActiveOnProject`. Participants carry no parent yet,
 * so every main contractor on the project oversees them; contract parties narrow it (P-CON-1). The
 * database repeats this rule in the trigger `attendance_device_acting_organisation`.
 */
export function overseenOrgIds(
  parties: readonly ProjectParty[],
  orgId: string,
): ReadonlySet<string> {
  const isMain = parties.some(
    (party) =>
      party.organisationId === orgId && party.partyType === 'main_contractor' && party.active,
  );
  if (!isMain) {
    return new Set();
  }
  const withLogin = new Set(
    parties
      .filter((party) => party.active && party.accessMode === 'user')
      .map((party) => party.organisationId),
  );
  return new Set(
    parties
      .filter((party) => party.accessMode === 'record_only' && !withLogin.has(party.organisationId))
      .map((party) => party.organisationId),
  );
}

/** True when `orgId` is on record only here and the project has no main contractor to act for it. */
export function hasNobodyToManage(parties: readonly ProjectParty[], orgId: string): boolean {
  const own = parties.filter((party) => party.organisationId === orgId && party.active);
  return (
    own.length > 0 &&
    own.every((party) => party.accessMode === 'record_only') &&
    !parties.some((party) => party.partyType === 'main_contractor' && party.active)
  );
}

/** True when a device in this state may post events. */
export function canPost(status: DeviceStatus): boolean {
  return status === 'active';
}

export interface EnrolFingerprintInput {
  readonly projectId: string;
  readonly name: string;
  readonly kind: DeviceKind;
  readonly locationId: string;
  readonly mode: DeviceMode;
  readonly credentialClass: CredentialClass;
  readonly ownerOrgId: string;
}

/** SHA-256 of the enrol request, so a repeated `clientId` with another body is detected. */
export function enrolFingerprint(input: EnrolFingerprintInput): string {
  return createHash('sha256').update(canonicalizeJson(input), 'utf8').digest('hex');
}

const IF_MATCH_PATTERN = /^(?:W\/)?"?(\d{1,15})"?$/;

/**
 * `If-Match` carries the device's `rowVersion` (ruling R2), quoted as an ETag: `"12"`. A weak
 * prefix or missing quotes are tolerated. Missing is 428, anything unparsable is 400.
 */
export function parseIfMatch(header: string | readonly string[] | undefined): number {
  if (header === undefined) {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.preconditionRequired,
      'Send the If-Match header with the rowVersion you last read.',
    );
  }
  const match = typeof header === 'string' ? IF_MATCH_PATTERN.exec(header.trim()) : null;
  if (match?.[1] === undefined) {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.ifMatchInvalid,
      'If-Match must be the rowVersion of the device, for example "3".',
    );
  }
  return Number(match[1]);
}
