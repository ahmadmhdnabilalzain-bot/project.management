/** Closed lists of attendance events (design `docs/design/06-site-attendance.md` section 2.5). */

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

/** The lists a client sees too: they are part of the API contract. */
export {
  UNVERIFIED_REASONS,
  VERIFICATION_STATES,
  ENTRY_REASONS,
  DECISIONS,
  REJECTION_REASONS,
  type UnverifiedReason,
  type VerificationState,
  type EntryReason,
  type DecisionKind,
  type RejectionReason,
} from '@pm/contracts';
