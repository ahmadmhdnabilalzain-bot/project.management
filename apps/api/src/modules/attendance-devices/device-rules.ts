import { createHash } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';
import type {
  CredentialClass,
  DeviceKind,
  DeviceMode,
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
