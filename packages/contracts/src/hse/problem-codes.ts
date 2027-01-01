/** Problem codes that HSE owns (designs `docs/design/04-hse-core.md` §6.4 and `04-hse-incidents.md` §7.3). Each is `422`. */
export const HSE_PROBLEM_CODES = {
  ptwLeadTimeNotMet: 'PTW_LEAD_TIME_NOT_MET',
  ptwNotEditable: 'PTW_NOT_EDITABLE',
  ptwPrerequisiteUnmet: 'PTW_PREREQUISITE_UNMET',
  ptwTeamInductionInvalid: 'PTW_TEAM_INDUCTION_INVALID',
  ptwConflictAckRequired: 'PTW_CONFLICT_ACK_REQUIRED',
  ptwNotPendingChecks: 'PTW_NOT_PENDING_CHECKS',
  ptwValidityExceeded: 'PTW_VALIDITY_EXCEEDED',
  ptwNotRenewalDue: 'PTW_NOT_RENEWAL_DUE',
  ptwPastValidity: 'PTW_PAST_VALIDITY',
  ptwNotIssued: 'PTW_NOT_ISSUED',
  ptwNotActive: 'PTW_NOT_ACTIVE',
  ptwNotSuspended: 'PTW_NOT_SUSPENDED',
  incidentOccurredInFuture: 'INCIDENT_OCCURRED_IN_FUTURE',
  incidentPrivateAlreadyRecorded: 'INCIDENT_PRIVATE_ALREADY_RECORDED',
  incidentTakesNoRecord: 'INCIDENT_TAKES_NO_RECORD',
  incidentNotClassifiable: 'INCIDENT_NOT_CLASSIFIABLE',
  incidentReasonRequired: 'INCIDENT_RECLASSIFY_REASON_REQUIRED',
  incidentNoticeNotPending: 'INCIDENT_NOTICE_NOT_PENDING',
  incidentNoticeSentOutOfRange: 'INCIDENT_NOTICE_SENT_OUT_OF_RANGE',
  incidentStageNotAllowed: 'INCIDENT_STAGE_NOT_ALLOWED',
  incidentCausesIncomplete: 'INCIDENT_CAUSES_INCOMPLETE',
  incidentCloseBlocked: 'INCIDENT_CLOSE_BLOCKED',
  personalIdentifierInText: 'PERSONAL_IDENTIFIER_IN_TEXT',
} as const;

export type HseProblemCode = (typeof HSE_PROBLEM_CODES)[keyof typeof HSE_PROBLEM_CODES];
