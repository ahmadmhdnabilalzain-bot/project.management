import type { AuthorityProblemCode } from '../authority/problem-codes.js';

/** Problem codes of handover. Each is `422`. */
export const HANDOVER_PROBLEM_CODES = {
  /** An edit of an item that is in review, accepted, waived or not applicable. */
  closeoutItemNotEditable: 'CLOSEOUT_ITEM_NOT_EDITABLE',
  /** A submit with no file and no drawing revision, or with a file that is not ready. */
  closeoutFilesRequired: 'CLOSEOUT_FILES_REQUIRED',
  /** A submit without the statement that no file carries a price. */
  closeoutPriceFreeDeclarationRequired: 'CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED',
  /** An as-built item without a published as-built revision. */
  closeoutAsBuiltRequired: 'CLOSEOUT_AS_BUILT_REQUIRED',
  /** The project has no main contractor to provide the package. */
  closeoutNoContractor: 'CLOSEOUT_NO_CONTRACTOR',
  /** The project has no consultant to review the item. */
  closeoutNoReviewer: 'CLOSEOUT_NO_REVIEWER',
  /** A waiver of an item that is accepted, waived, in review, optional or not applicable. */
  closeoutItemNotWaivable: 'CLOSEOUT_ITEM_NOT_WAIVABLE',
  /** A waiver of this item already waits for the employer. */
  closeoutWaiverPending: 'CLOSEOUT_WAIVER_PENDING',
  /** A reopening of an item that is not accepted. */
  closeoutItemNotReopenable: 'CLOSEOUT_ITEM_NOT_REOPENABLE',
  /** Nobody on the project can approve a waiver. */
  closeoutNoApprover: 'CLOSEOUT_NO_APPROVER',
  /** A request for a new due date of this item already waits for the reviewer. */
  closeoutDueRequestPending: 'CLOSEOUT_DUE_REQUEST_PENDING',
  /** A new due date that is past, or the date that stands. */
  closeoutDueDateInvalid: 'CLOSEOUT_DUE_DATE_INVALID',
  /** A taking over while a hold point is not released. */
  holdPointsUnreleased: 'HOLD_POINTS_UNRELEASED',
  /** A taking over while a critical snag is open. */
  criticalSnagsOpen: 'CRITICAL_SNAGS_OPEN',
  /** A taking over while nobody recorded or attested the quality records. */
  qualityRecordsUnattested: 'QUALITY_RECORDS_UNATTESTED',
  /** A taking over with no required item and no attestation that none is needed. */
  closeoutChecklistEmpty: 'CLOSEOUT_CHECKLIST_EMPTY',
  /** A taking over while a required item is neither accepted nor waived. */
  closeoutItemsOpen: 'CLOSEOUT_ITEMS_OPEN',
  /** A taking over with authority outputs neither verified nor attested. */
  authorityOutputsUnverified: 'AUTHORITY_OUTPUTS_UNVERIFIED',
  /** The contract form needs an Engineer and the main contract names none. */
  tocNoDecider: 'TOC_NO_DECIDER',
  tocIssuerNotResolved: 'TOC_ISSUER_NOT_RESOLVED',
  /** Another certificate of the same scope is open or certified. */
  tocScopeOverlap: 'TOC_SCOPE_OVERLAP',
  /** A change of a certificate that is not a draft or refused. */
  tocNotEditable: 'TOC_NOT_EDITABLE',
  /** A withdrawal once the inspection has begun. */
  tocNotWithdrawable: 'TOC_NOT_WITHDRAWABLE',
  /** A completion date in the future or before the project start. */
  tocCompletionDateInvalid: 'TOC_COMPLETION_DATE_INVALID',
  closeoutWorksTakenOver: 'CLOSEOUT_WORKS_TAKEN_OVER',
  /** An attestation of this kind already stands. */
  handoverAttestationExists: 'HANDOVER_ATTESTATION_EXISTS',
  handoverAttestationFinal: 'HANDOVER_ATTESTATION_FINAL',
} as const;

export type HandoverProblemCode =
  (typeof HANDOVER_PROBLEM_CODES)[keyof typeof HANDOVER_PROBLEM_CODES];

export const HANDOVER_PROBLEM_STATUS: Readonly<Record<HandoverProblemCode, number>> =
  Object.fromEntries(Object.values(HANDOVER_PROBLEM_CODES).map((code) => [code, 422])) as Record<
    HandoverProblemCode,
    number
  >;

/**
 * What the gate of a taking over answers with (design section 5.4). A missing authority output is
 * the authority register's own code, declared there.
 */
export type TocGateCode = Extract<
  HandoverProblemCode | AuthorityProblemCode,
  | 'HOLD_POINTS_UNRELEASED'
  | 'CRITICAL_SNAGS_OPEN'
  | 'QUALITY_RECORDS_UNATTESTED'
  | 'CLOSEOUT_CHECKLIST_EMPTY'
  | 'CLOSEOUT_ITEMS_OPEN'
  | 'MANDATORY_APPROVAL_MISSING'
  | 'AUTHORITY_OUTPUTS_UNVERIFIED'
>;
