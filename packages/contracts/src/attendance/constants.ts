/** No attendance event or project day is older than this year. */
export const EARLIEST_ATTENDANCE_YEAR = 2000;

/** Why an event is not yet counted. The first that applies wins, in this order. */
export const UNVERIFIED_REASONS = [
  'WORKER_UNMAPPED',
  'WORKER_NOT_DEPLOYED',
  'MANUAL_PENDING_COSIGN',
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
