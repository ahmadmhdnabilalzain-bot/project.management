/** Closed lists of attendance events (design `docs/design/06-site-attendance.md` section 2.5). */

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

/** What the method proves about who was there. A hand-marked entry proves nothing. */
export const ASSURANCE_LEVELS = [
  'device_verified',
  'attended_qr',
  'unattended_qr',
  'vendor_asserted',
] as const;
export type Assurance = (typeof ASSURANCE_LEVELS)[number];

/**
 * Why nobody stands in for a device whose owner is record-only or has left: the event then goes to
 * the holder of the worker alone, or is read by nobody.
 */
export const NO_STAND_IN_REASONS = [
  'NO_MAIN_CONTRACTOR',
  'SEVERAL_MAIN_CONTRACTORS',
  'OTHER_MAIN_CONTRACTOR',
] as const;
export type NoStandInReason = (typeof NO_STAND_IN_REASONS)[number];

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
