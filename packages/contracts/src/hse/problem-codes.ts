/** Problem codes that HSE owns (design `docs/design/04-hse-core.md` §6.4). Each is `422`. */
export const HSE_PROBLEM_CODES = {
  ptwLeadTimeNotMet: 'PTW_LEAD_TIME_NOT_MET',
  ptwNotEditable: 'PTW_NOT_EDITABLE',
  ptwPlaceHasReadings: 'PTW_PLACE_HAS_READINGS',
  ptwPrerequisiteUnmet: 'PTW_PREREQUISITE_UNMET',
  ptwTeamInductionInvalid: 'PTW_TEAM_INDUCTION_INVALID',
  ptwConflictAckRequired: 'PTW_CONFLICT_ACK_REQUIRED',
  ptwStopStands: 'PTW_STOP_STANDS',
  ptwNotPendingChecks: 'PTW_NOT_PENDING_CHECKS',
  ptwValidityExceeded: 'PTW_VALIDITY_EXCEEDED',
  ptwNotRenewalDue: 'PTW_NOT_RENEWAL_DUE',
  ptwTotalValidityExceeded: 'PTW_TOTAL_VALIDITY_EXCEEDED',
  ptwRenewalNotRequested: 'PTW_RENEWAL_NOT_REQUESTED',
  ptwPastValidity: 'PTW_PAST_VALIDITY',
  ptwNotIssued: 'PTW_NOT_ISSUED',
  ptwNotActive: 'PTW_NOT_ACTIVE',
  ptwNotSuspended: 'PTW_NOT_SUSPENDED',
} as const;

export type HseProblemCode = (typeof HSE_PROBLEM_CODES)[keyof typeof HSE_PROBLEM_CODES];
