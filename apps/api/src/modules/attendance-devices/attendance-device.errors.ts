import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/**
 * Stable reasons a device operation is refused (Standards §5). One reason, one problem code and
 * status. Ruling R3: 409 only for `STALE_VERSION`; every other business rule is 422 with its
 * own code. A missing or hidden id in the path is 404 `NOT_FOUND`, an id in the body 422
 * `REFERENCE_INVALID` (R4).
 */
export const DEVICE_ERROR_REASONS = {
  projectNotFound: 'PROJECT_NOT_FOUND',
  deviceNotFound: 'DEVICE_NOT_FOUND',
  locationInvalid: 'LOCATION_INVALID',
  ownerOrganisationInvalid: 'OWNER_ORGANISATION_INVALID',
  noMainContractor: 'NO_MAIN_CONTRACTOR',
  clientIdReused: 'CLIENT_ID_REUSED',
  separationOfDuties: 'SEPARATION_OF_DUTIES',
  stateInvalid: 'DEVICE_STATE_INVALID',
  preconditionRequired: 'PRECONDITION_REQUIRED',
  ifMatchInvalid: 'IF_MATCH_INVALID',
  cursorInvalid: 'CURSOR_INVALID',
  batchInvalid: 'BATCH_INVALID',
  staleVersion: 'STALE_VERSION',
  sealingUnavailable: 'SEALING_UNAVAILABLE',
} as const;

export type DeviceErrorReason = (typeof DEVICE_ERROR_REASONS)[keyof typeof DEVICE_ERROR_REASONS];

const PROBLEMS: Readonly<
  Record<DeviceErrorReason, { readonly code: ProblemCode; readonly status: number }>
> = {
  [DEVICE_ERROR_REASONS.projectNotFound]: { code: PROBLEM_CODES.notFound, status: 404 },
  [DEVICE_ERROR_REASONS.deviceNotFound]: { code: PROBLEM_CODES.notFound, status: 404 },
  [DEVICE_ERROR_REASONS.locationInvalid]: { code: PROBLEM_CODES.referenceInvalid, status: 422 },
  [DEVICE_ERROR_REASONS.ownerOrganisationInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: 422,
  },
  [DEVICE_ERROR_REASONS.noMainContractor]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: 422,
  },
  [DEVICE_ERROR_REASONS.clientIdReused]: { code: PROBLEM_CODES.clientIdReused, status: 422 },
  [DEVICE_ERROR_REASONS.separationOfDuties]: {
    code: PROBLEM_CODES.segregationOfDuties,
    status: 422,
  },
  [DEVICE_ERROR_REASONS.stateInvalid]: { code: PROBLEM_CODES.deviceStateInvalid, status: 422 },
  [DEVICE_ERROR_REASONS.preconditionRequired]: {
    code: PROBLEM_CODES.preconditionRequired,
    status: 428,
  },
  [DEVICE_ERROR_REASONS.ifMatchInvalid]: { code: PROBLEM_CODES.validationFailed, status: 400 },
  [DEVICE_ERROR_REASONS.cursorInvalid]: { code: PROBLEM_CODES.validationFailed, status: 400 },
  [DEVICE_ERROR_REASONS.batchInvalid]: { code: PROBLEM_CODES.validationFailed, status: 400 },
  [DEVICE_ERROR_REASONS.staleVersion]: { code: PROBLEM_CODES.staleVersion, status: 409 },
  [DEVICE_ERROR_REASONS.sealingUnavailable]: {
    code: PROBLEM_CODES.serviceUnavailable,
    status: 503,
  },
};

export class AttendanceDeviceError extends DomainError {
  constructor(
    readonly reason: DeviceErrorReason,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status } = PROBLEMS[reason];
    super(code, status, message, options);
  }
}

/** The one 401 every failed device authentication gets: it never says which check failed. */
export class DeviceAuthenticationError extends DomainError {
  constructor(readonly internalReason: string) {
    super(PROBLEM_CODES.unauthorized, 401, 'The device could not be authenticated.');
  }
}

/** A valid device that may not post (suspended or not yet approved). */
export class DeviceInactiveError extends DomainError {
  constructor(readonly deviceStatus: string) {
    super(PROBLEM_CODES.forbidden, 403, 'This device is not active.');
  }
}

/** A revoked device on the normal route: it may only use the quarantine route (design 06 section 3.3). */
export class DeviceRevokedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.deviceRevoked, 403, 'This device was revoked. Use the quarantine route.');
  }
}

export class IngestRateLimitedError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many ingest requests from this device.');
  }
}
