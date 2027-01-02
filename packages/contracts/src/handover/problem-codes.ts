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
  /** An attestation of this kind already stands. */
  handoverAttestationExists: 'HANDOVER_ATTESTATION_EXISTS',
  /** An issue while a required item is not accepted or waived, or with nothing accepted. */
  packageNotComplete: 'PACKAGE_NOT_COMPLETE',
  /** More files than one transmittal sheet can list. */
  packageTooLarge: 'PACKAGE_TOO_LARGE',
} as const;

export type HandoverProblemCode =
  (typeof HANDOVER_PROBLEM_CODES)[keyof typeof HANDOVER_PROBLEM_CODES];

export const HANDOVER_PROBLEM_STATUS: Readonly<Record<HandoverProblemCode, number>> =
  Object.fromEntries(Object.values(HANDOVER_PROBLEM_CODES).map((code) => [code, 422])) as Record<
    HandoverProblemCode,
    number
  >;
