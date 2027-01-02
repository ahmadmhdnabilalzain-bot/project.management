/** No attendance event or project day is older than this year. */
export const EARLIEST_ATTENDANCE_YEAR = 2000;

/** Why an event is not yet counted. The first that applies wins, in this order. */
export const UNVERIFIED_REASONS = [
  'WORKER_UNMAPPED',
  'WORKER_NOT_DEPLOYED',
  'MANUAL_PENDING_COSIGN',
  'IMPORT_PENDING_COSIGN',
  'IMPORT_REJECTED',
  'LIST_STALE',
  'LATE_FROM_REVOKED_DEVICE',
  'CLOCK_SKEW',
  'TIME_AFTER_SEND',
  'SEQ_GAP',
  'EMPLOYER_INACTIVE',
] as const;
export type UnverifiedReason = (typeof UNVERIFIED_REASONS)[number];

export const VERIFICATION_STATES = ['verified', 'unverified'] as const;
export type VerificationState = (typeof VERIFICATION_STATES)[number];

/** Why a company typed an entry by hand. No free text: it could name a person. */
export const ENTRY_REASONS = [
  'DEVICE_UNAVAILABLE',
  'FORGOT_TO_SWIPE',
  'CREDENTIAL_PROBLEM',
  /** The only reason that names an earlier event, which the new row corrects. */
  'WRONG_RECORD',
] as const;
export type EntryReason = (typeof ENTRY_REASONS)[number];

export const DECISIONS = ['confirmed', 'rejected'] as const;
export type DecisionKind = (typeof DECISIONS)[number];

export const REJECTION_REASONS = [
  'NOT_ON_SITE',
  'WRONG_TIME',
  'WRONG_WORKER',
  'DUPLICATE',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const DEVICE_KINDS = [
  'kiosk',
  'biometric',
  'face',
  'card_reader',
  'turnstile',
  'gateway',
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** Attended: a person runs the device. Unattended: it stands alone at a gate (design 06 section 2.4). */
export const DEVICE_MODES = ['unattended', 'attended'] as const;
export type DeviceMode = (typeof DEVICE_MODES)[number];

/**
 * How a device proves itself. Slice 1 verifies `vendor_hmac` and `managed` (a per-device HMAC
 * secret). `managed_web` (a browser key) and `vendor_pull` (the platform polls the vendor) are
 * registered but cannot ingest until the slices that build them.
 */
export const CREDENTIAL_CLASSES = ['managed_web', 'managed', 'vendor_hmac', 'vendor_pull'] as const;
export type CredentialClass = (typeof CREDENTIAL_CLASSES)[number];

export const DEVICE_STATUSES = ['pending', 'active', 'suspended', 'revoked'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

/** Closed reason codes: no free text on a device record (identifiers and codes only). */
export const DEVICE_REASONS = [
  'lost',
  'stolen',
  'compromised',
  'decommissioned',
  'faulty',
  'investigation',
  'other',
] as const;
export type DeviceReason = (typeof DEVICE_REASONS)[number];
