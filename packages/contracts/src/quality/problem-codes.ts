/**
 * Problem codes that quality owns (design `docs/design/04-quality.md` §5.3). Each is `422` with
 * the code as the top-level `code` (leader ruling R3). The slice that first raises a code adds its
 * test and its EN and AR titles; this file reserves the names and statuses.
 */
export const QUALITY_PROBLEM_CODES = {
  /** An edit to a WIR or MIR that is not in `Draft` or `Returned` and has no result. `WIR_ALREADY_DECIDED` wins once the attempt has a result. */
  inspectionNotEditable: 'INSPECTION_NOT_EDITABLE',
  /** A slot action on a request that is not `Submitted` or has a confirmed slot. */
  inspectionNotBookable: 'INSPECTION_NOT_BOOKABLE',
  /** A cancel or an edit once the attempt has a result recorded. Wins over `INSPECTION_NOT_EDITABLE`. */
  wirAlreadyDecided: 'WIR_ALREADY_DECIDED',
  /** Raising an NCR or a blocker from a WIR attempt that is not `Rejected`. */
  wirNotRejected: 'WIR_NOT_REJECTED',
  /** A change to an authority inspection that is cancelled or already has its result and report. */
  authorityInspectionNotOpen: 'AUTHORITY_INSPECTION_NOT_OPEN',
  /** Marking done or closing an authority comment action out of order. */
  authorityActionNotOpen: 'AUTHORITY_ACTION_NOT_OPEN',
  /** A cost decision on an NCR whose responsible organisation has no contract. */
  ncrHasNoContract: 'NCR_HAS_NO_CONTRACT',
  /** A no-contract decision on an NCR whose responsible organisation has a contract. */
  ncrHasContract: 'NCR_HAS_CONTRACT',
  /** The caller holds several contracts with the responsible organisation and named none. */
  ncrContractAmbiguous: 'NCR_CONTRACT_AMBIGUOUS',
  /** A change to an NCR that is `Closed`, `EffectivenessChecked` or `Void`, including `PUT .../cost`. */
  ncrNotOpen: 'NCR_NOT_OPEN',
  /** Rewriting or sending an inspection and test plan that is not a draft. */
  itpNotDraft: 'ITP_NOT_DRAFT',
  /** Activating a plan that is not approved. */
  itpNotApproved: 'ITP_NOT_APPROVED',
  /** Closing a plan that is not active. */
  itpNotActive: 'ITP_NOT_ACTIVE',
  /** R-4: sending a plan with no point, or a point without criteria. */
  itpIncomplete: 'ITP_INCOMPLETE',
  /** Closing a plan while a hold point of it is not released. */
  itpHoldPointUnreleased: 'ITP_HOLD_POINT_UNRELEASED',
  /** Issuing an NCR that is not a draft. */
  ncrNotDraft: 'NCR_NOT_DRAFT',
  /** Acknowledging or voiding an NCR that is not `Issued`. */
  ncrNotIssued: 'NCR_NOT_ISSUED',
  /** Submitting RCA and CAPA before acknowledgement. */
  ncrNotAcknowledged: 'NCR_NOT_ACKNOWLEDGED',
  /** Reporting rectification before the RCA and CAPA are accepted. */
  ncrNotAccepted: 'NCR_NOT_ACCEPTED',
  /** An effectiveness check on an NCR that is not `Closed`. */
  ncrNotClosed: 'NCR_NOT_CLOSED',
  /** An edit to a snag past `Assigned`. */
  snagNotEditable: 'SNAG_NOT_EDITABLE',
  /** Assigning or waiving a snag that is not `Open`. */
  snagNotOpen: 'SNAG_NOT_OPEN',
  /** Rectifying a snag that is not `Assigned`. */
  snagNotAssigned: 'SNAG_NOT_ASSIGNED',
  /** Verifying a snag that is not `Rectified`. */
  snagNotRectified: 'SNAG_NOT_RECTIFIED',
  /** Accepting a snag that is not `Verified`. */
  snagNotVerified: 'SNAG_NOT_VERIFIED',
  /** The WIR references a superseded revision. Extension member `currentRevisionId` (only when visible to the caller). */
  drawingRevisionSuperseded: 'DRAWING_REVISION_SUPERSEDED',
  /** A predecessor hold point of the linked ITP point has no release. */
  holdPointPredecessorUnreleased: 'HOLD_POINT_PREDECESSOR_UNRELEASED',
  /** R-51. The extension member lists the open action ids. */
  openCommentActions: 'OPEN_COMMENT_ACTIONS',
  /** R-7. `errors[]` lists item keys. */
  checklistIncomplete: 'CHECKLIST_INCOMPLETE',
  /** R-52. */
  itpLinkOrReasonRequired: 'ITP_LINK_OR_REASON_REQUIRED',
  /** The requested slot is inside the ITP point's notice hours. */
  noticePeriodNotMet: 'NOTICE_PERIOD_NOT_MET',
  /** Past, zero length, or a confirmed slot already exists. */
  slotInvalid: 'SLOT_INVALID',
  /** R-9. */
  geotaggedPhotoRequired: 'GEOTAGGED_PHOTO_REQUIRED',
  /** R-11. */
  mirMasMismatch: 'MIR_MAS_MISMATCH',
  /** R-16. */
  ncrRcaIncomplete: 'NCR_RCA_INCOMPLETE',
  /** Close without a passed re-inspection. */
  ncrReinspectionRequired: 'NCR_REINSPECTION_REQUIRED',
  /** R-17: close while `cost_state` is `pending_decision`. */
  ncrBackchargeDecisionRequired: 'NCR_BACKCHARGE_DECISION_REQUIRED',
  /** R-44. */
  snagRectificationPhotoRequired: 'SNAG_RECTIFICATION_PHOTO_REQUIRED',
  /** A result other than `not_held` was recorded without the uploaded report. */
  authorityReportRequired: 'AUTHORITY_REPORT_REQUIRED',
} as const;

export type QualityProblemCode = (typeof QUALITY_PROBLEM_CODES)[keyof typeof QUALITY_PROBLEM_CODES];

/** The HTTP status of each code. All are business-rule failures, so 422 (R3). */
export const QUALITY_PROBLEM_STATUS: Readonly<Record<QualityProblemCode, 422>> = Object.fromEntries(
  Object.values(QUALITY_PROBLEM_CODES).map((code) => [code, 422 as const]),
) as Record<QualityProblemCode, 422>;
