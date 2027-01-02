/** Problem codes of the variation register (design variations-and-deviations §11.6). All `422`. */
export const VARIATION_PROBLEM_CODES = {
  variationContractKindNotSupported: 'VARIATION_CONTRACT_KIND_NOT_SUPPORTED',
  variationNotEditable: 'VARIATION_NOT_EDITABLE',
  variationAlreadyDecided: 'VARIATION_ALREADY_DECIDED',
  proposalIncomplete: 'PROPOSAL_INCOMPLETE',
  variationReviewerMissing: 'VARIATION_REVIEWER_MISSING',
  eotBasisRequired: 'EOT_BASIS_REQUIRED',
  eotDaysInvalid: 'EOT_DAYS_INVALID',
  eotNotEditable: 'EOT_NOT_EDITABLE',
  eotNoticeKept: 'EOT_NOTICE_KEPT',
  eotReviewerMissing: 'EOT_REVIEWER_MISSING',
  eotDeterminationRequired: 'EOT_DETERMINATION_REQUIRED',
  weatherGroundNotConfigured: 'WEATHER_GROUND_NOT_CONFIGURED',
  deviationAlreadyDecided: 'DEVIATION_ALREADY_DECIDED',
  deviationLocationRequired: 'DEVIATION_LOCATION_REQUIRED',
  deviationBaselineRequired: 'DEVIATION_BASELINE_REQUIRED',
  deviationReviewerMissing: 'DEVIATION_REVIEWER_MISSING',
  approvalDelegationUnavailable: 'APPROVAL_DELEGATION_UNAVAILABLE',
  subcontractDelayEventRequired: 'SUBCONTRACT_DELAY_EVENT_REQUIRED',
} as const;

export type VariationProblemCode =
  (typeof VARIATION_PROBLEM_CODES)[keyof typeof VARIATION_PROBLEM_CODES];
